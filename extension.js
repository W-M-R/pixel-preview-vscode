const fs = require('node:fs/promises');
const path = require('node:path');
const { homedir, tmpdir } = require('node:os');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

const viewTypes = ['pixelPreview.image', 'pixelPreview.commonImage'];
const native = new Set(['.gif', '.svg']);
const maxInput = 1024 ** 3;
const maxNative = 24 * 1024 ** 2;
const maxOutput = 160 * 1024 ** 2;

class LatestQueue {
  constructor() { this.pending = []; this.active = false; }
  run(signal, fn) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Error('Cancelled'));
      const onAbort = () => {
        this.pending = this.pending.filter(item => item !== job);
        reject(new Error('Cancelled'));
      };
      const job = { signal, fn, resolve, reject, onAbort };
      signal.addEventListener('abort', onAbort, { once: true });
      this.pending.push(job);
      void this.drain();
    });
  }
  async drain() {
    if (this.active) return;
    this.active = true;
    try {
      while (this.pending.length) {
        const job = this.pending.pop();
        job.signal.removeEventListener('abort', job.onAbort);
        try { job.resolve(await job.fn()); } catch (error) { job.reject(error); }
      }
    } finally { this.active = false; }
  }
}

function validateMetadata(value) {
  const { width, height, originalWidth, originalHeight, kind } = value;
  if (![width, height, originalWidth, originalHeight].every(n => Number.isSafeInteger(n) && n > 0 && n <= 110_000_000)
      || width * height > 64_000_000 || Math.max(width, height) > 12_000
      || !['embedded', 'raw', 'reduced', 'image', 'first frame'].includes(kind)) {
    throw new Error('Invalid preview dimensions or decoder output.');
  }
  return { width, height, originalWidth, originalHeight, kind };
}

function execute(python, args, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('Cancelled'));
    // No shell, no image-directory imports, no implicit dependency installation.
    const child = spawn(python, ['-I', ...args], {
      cwd: homedir(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
    });
    let out = '', err = '', failure;
    const kill = message => { failure ||= new Error(message); child.kill('SIGKILL'); };
    const onAbort = () => kill('Cancelled');
    const timeout = setTimeout(() => kill('The decoder timed out. Try Quick Preview.'), 90_000);
    signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8').on('data', s => { if ((out += s).length > 4000) kill('Unexpected decoder output.'); });
    child.stderr.setEncoding('utf8').on('data', s => { if ((err += s).length > 4000) kill('Unexpected decoder output.'); });
    child.on('error', error => { failure ||= error; });
    child.on('close', (code, sig) => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
      if (failure?.code === 'ENOENT') reject(new Error('Python was not found on the host running the extension. See Pixel Preview’s README to install the decoders.'));
      else if (failure) reject(failure);
      else if (code !== 0) reject(new Error(err.trim() || `Decode stopped (${sig || code}); try Quick Preview.`));
      else {
        try { resolve(validateMetadata(JSON.parse(out))); } catch (error) { reject(error); }
      }
    });
  });
}

async function findPython(extensionPath) {
  const windows = process.platform === 'win32';
  const executable = windows ? ['Scripts', 'python.exe'] : ['bin', 'python3'];
  const paths = [path.join(homedir(), '.local', 'share', 'pixel-preview', 'venv', ...executable),
    path.join(extensionPath, '.venv', ...executable)];
  for (const candidate of paths) {
    try { await fs.access(candidate); return candidate; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return windows ? 'python' : 'python3';
}

function activate(context) {
  const vscode = require('vscode');
  const queue = new LatestQueue();
  const sessions = new Set();
  const vscodeUri = value => vscode.Uri.file(value);
  const media = vscode.Uri.joinPath(context.extensionUri, 'media');
  const renderer = vscode.Uri.joinPath(context.extensionUri, 'decoder', 'render.py').fsPath;
  const nameFor = uri => path.posix.basename(uri.path);
  const output = vscode.window.createOutputChannel('Pixel Preview');
  context.subscriptions.push(output, { dispose: () => { for (const stop of sessions) stop(); } });

  const provider = {
    openCustomDocument(uri) { return { uri, dispose() {} }; },
    async resolveCustomEditor(document, panel, token) {
      // Remote SSH turns workspace resources into host-local paths for this workspace extension.
      const source = document.uri.fsPath;
      const suffix = path.extname(source).toLowerCase();
      const direct = native.has(suffix);
      const web = panel.webview;
      const dir = await fs.mkdtemp(path.join(tmpdir(), 'pixel-preview-'));
      if (token.isCancellationRequested) { await fs.rm(dir, { recursive: true, force: true }); return; }
      const root = vscodeUri(dir);
      const files = new Map();
      let dead = false, ready = false, current, running, generation = 0;
      let wanted = 'draft';
      web.options = { enableScripts: true, localResourceRoots: [media, root] };

      // VS Code destroys hidden webviews unless retainContextWhenHidden is true. Keep only
      // the encoded on-disk draft, not decoded pixels or full-resolution frames, on hide.
      function show(track, mode) {
        current = mode;
        return web.postMessage({ type: 'image', mode, url: web.asWebviewUri(vscodeUri(track.file)).toString(),
          name: nameFor(document.uri), ...track.meta });
      }
      function load(mode) {
        if (dead || !ready || !panel.visible) return;
        wanted = direct ? 'draft' : mode;
        if (running?.mode === wanted) return;
        if (running) running.ctrl.abort();
        const request = ++generation;
        const selected = wanted;
        const cached = files.get(selected);
        if (cached) {
          running = undefined;
          void show(cached, selected);
          return;
        }
        const ctrl = new AbortController();
        running = { mode: selected, ctrl };
        void web.postMessage({ type: 'loading', mode: selected });
        void queue.run(ctrl.signal, async () => {
          if (!['file', 'vscode-remote'].includes(document.uri.scheme)) throw new Error('This preview needs a local file or Remote SSH workspace.');
          const stat = await fs.stat(source);
          if (!stat.isFile() || stat.size > (direct ? maxNative : maxInput)) {
            throw new Error('This file is not a regular image file or exceeds the preview size limit.');
          }
          if (ctrl.signal.aborted) return;
          const raw = rawFormats.has(suffix);
          const ext = direct ? suffix : selected === 'draft' ? '.webp' : raw ? '.jpg' : '.png';
          const file = path.join(dir, `${request}${ext}`);
          try {
            let meta;
            const start = Date.now();
            if (direct) {
              // An <img> displays SVG in image mode, with scripts disabled by Chromium.
              // Copy into our private resource root rather than allowlist any source directory.
              await fs.copyFile(source, file);
              meta = { kind: 'native' };
            } else {
              const python = await findPython(context.extensionPath);
              meta = await execute(python, [renderer, source, file, selected], ctrl.signal);
            }
            const outputStat = await fs.stat(file);
            if (!outputStat.size || outputStat.size > maxOutput) throw new Error('The generated image exceeds the preview size limit.');
            if (dead || ctrl.signal.aborted || request !== generation) { await fs.rm(file, { force: true }); return; }
            files.set(selected, { file, meta });
            output.appendLine(`${suffix} ${selected}: ${meta.kind} ${meta.width || 'native'}×${meta.height || 'native'}, ${outputStat.size} bytes, ${Date.now() - start} ms`);
            await show(files.get(selected), selected);
          } catch (error) {
            await fs.rm(file, { force: true }).catch(() => {});
            throw error;
          }
        }).catch(error => {
          if (dead || ctrl.signal.aborted || request !== generation) return;
          // Avoid including filesystem paths in the output channel; show details in the preview only.
          output.appendLine(`${suffix} ${selected}: decode failed`);
          void web.postMessage({ type: 'error', mode: current || 'draft', message: error.message });
        }).finally(() => { if (request === generation) running = undefined; });
      }
      function stop() {
        dead = true;
        sessions.delete(stop);
        running?.ctrl.abort();
        void fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
      sessions.add(stop);
      panel.onDidDispose(stop);
      panel.onDidChangeViewState(() => {
        if (panel.visible) return; // The next webview bootstrap sends `ready`.
        ready = false;
        running?.ctrl.abort();
        running = undefined;
        ++generation;
        current = undefined;
        wanted = 'draft';
        const detail = files.get('detail');
        files.delete('detail');
        if (detail) void fs.rm(detail.file, { force: true }).catch(() => {});
      });
      web.onDidReceiveMessage(msg => {
        if (msg?.type === 'ready') {
          ready = true;
          load(wanted);
        } else if (msg?.type === 'quality' && (msg.mode === 'draft' || msg.mode === 'detail')) load(msg.mode);
        else if (msg?.type === 'rendered' && current === msg.mode && files.has(current)) {
          output.appendLine(`${suffix} ${current}: displayed in the editor`);
        }
      });
      web.html = markup(web, media, vscode, direct);
    },
  };
  for (const type of viewTypes) context.subscriptions.push(vscode.window.registerCustomEditorProvider(type, provider,
    { webviewOptions: { retainContextWhenHidden: false }, supportsMultipleEditorsPerDocument: true }));
}

const rawFormats = new Set('dng arw cr2 cr3 crw nef nrw raf raw orf rw2 pef srw sr2 srf rwl ang erf mos mrw x3f 3fr iiq'.split(' ').map(ext => `.${ext}`));

function markup(web, media, vscode, direct) {
  const nonce = randomUUID();
  const asset = name => web.asWebviewUri(vscode.Uri.joinPath(media, name));
  const cn = vscode.env.language.startsWith('zh');
  const t = (en, zh) => cn ? zh : en;
  return `<!doctype html>
<html lang="${cn ? 'zh-CN' : 'en'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${web.cspSource}; style-src ${web.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${asset('preview.css')}"><title>Pixel Preview</title></head>
<body data-native="${Number(direct)}"><header aria-label="${t('Image controls', '图片控件')}">
<div class="group" role="group" aria-label="${t('Zoom', '缩放')}">
<button id="fit" aria-pressed="true" title="${t('Fit to editor (0)', '适合窗口 (0)')}">${t('Fit', '适合窗口')}</button>
<button id="actual" aria-pressed="false" title="${t('One image pixel per display pixel (1)', '一个图像像素对应一个屏幕像素 (1)')}">1:1</button>
<button id="minus" aria-label="${t('Zoom out', '缩小')}" title="${t('Zoom out (−)', '缩小 (−)')}">−</button>
<button id="plus" aria-label="${t('Zoom in', '放大')}" title="${t('Zoom in (+)', '放大 (+)')}">+</button>
<output id="zoom" aria-label="${t('Zoom level', '缩放比例')}">—</output></div>
<div class="group quality" role="group" aria-label="${t('Preview quality', '预览质量')}" ${direct ? 'hidden' : ''}>
<button id="draft" aria-pressed="true">${t('Quick Preview', '快速预览')}</button>
<button id="detail" aria-pressed="false" title="${t('Decode the source at full spatial resolution', '以原文件的像素尺寸解码')}">${t('Original Pixels', '原始像素')}</button></div></header>
<main id="viewport" tabindex="0" aria-label="${t('Image viewport; use arrow keys to pan', '图片浏览区，方向键平移')}"><div id="frame"></div></main>
<footer><span id="summary"></span><span id="status" role="status"></span></footer>
<script nonce="${nonce}" src="${asset('preview.js')}"></script></body></html>`;
}

module.exports = { activate, LatestQueue, validateMetadata, rawFormats, markup };
