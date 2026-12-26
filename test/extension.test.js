const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { LatestQueue, validateMetadata, rawFormats, markup } = require('../extension');
const manifest = require('../package.json');

function matches(glob, filename) {
  return new RegExp('^' + glob.replace('*.', '.*\\.') + '$').test(filename);
}

test('VS Code default selectors cover upper/lower/mixed case for each RAW format', () => {
  const [primary, secondary] = manifest.contributes.customEditors;
  assert.equal(primary.priority, 'default');
  assert.equal(secondary.priority, 'option');
  for (const ext of rawFormats) {
    for (const name of ['IMG' + ext.toUpperCase(), 'img' + ext, 'Photo' + ext[0] + ext[1].toUpperCase() + ext.slice(2)]) {
      assert.ok(primary.selector.some(s => matches(s.filenamePattern, name)), name);
    }
  }
  assert.ok(!primary.selector.some(s => matches(s.filenamePattern, 'regular.JPG')));
});

test('decoder metadata is bounded and checked', () => {
  const meta = { width: 6048, height: 4024, originalWidth: 6048, originalHeight: 4024, kind: 'raw' };
  assert.deepEqual(validateMetadata(meta), meta);
  assert.throws(() => validateMetadata({ ...meta, width: 0 }));
  assert.throws(() => validateMetadata({ ...meta, width: 8001, height: 8000 }));
  assert.throws(() => validateMetadata({ ...meta, width: 12001, height: 1 }));
  assert.throws(() => validateMetadata({ ...meta, width: '6048' }));
  assert.throws(() => validateMetadata({ ...meta, kind: 'unrecognized' }));
});

test('only one decoder runs; most recent job next; an aborted job never starts', async () => {
  const queue = new LatestQueue();
  const abort = new AbortController(), live = new AbortController().signal;
  const calls = [];
  let release;
  const a = queue.run(live, () => new Promise(done => { calls.push('a'); release = done; }));
  const b = queue.run(live, () => calls.push('b'));
  const c = queue.run(abort.signal, () => calls.push('c'));
  const d = queue.run(live, () => calls.push('d'));
  abort.abort();
  await assert.rejects(c, /Cancelled/);
  assert.deepEqual(calls, ['a']);
  release();
  await Promise.all([a, b, d]);
  assert.deepEqual(calls, ['a', 'd', 'b']);
});

test('view is localized, has a strict CSP, and loads all files from the extension', () => {
  const web = { cspSource: 'https://*.example.test', asWebviewUri: value => value };
  const vscode = { env: { language: 'zh-cn' }, Uri: { joinPath: (p, asset) => `${p}/${asset}` } };
  const html = markup(web, 'https://local.test/media', vscode, false);
  assert.match(html, /lang="zh-CN"/);
  assert.match(html, /原始像素/);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /unsafe-inline/);
  const [, nonce] = html.match(/script-src 'nonce-([0-9a-f-]+)'/);
  assert.ok(html.includes(`nonce="${nonce}"`));
  for (const file of ['preview.js', 'preview.css']) assert.ok(fs.existsSync(require('node:path').join(__dirname, '../media', file)) && html.includes(`/media/${file}`));
});
