(() => {
  'use strict';
  const vscode = acquireVsCodeApi();
  const el = id => document.getElementById(id);
  const cn = document.documentElement.lang.startsWith('zh');
  const text = (en, zh) => cn ? zh : en;
  const direct = document.body.dataset.native === '1';
  const area = el('viewport'), frame = el('frame'), status = el('status'), summary = el('summary');
  const pad = 20;
  let img, pending, rev = 0, info, mode = 'draft', zoom = 'fit', ratio = 1, drag, busy;

  function setStatus(value, error = false) {
    status.textContent = value;
    status.toggleAttribute('data-error', error);
  }
  function controls() {
    for (const id of ['fit', 'actual', 'minus', 'plus']) el(id).disabled = !img;
    for (const id of ['draft', 'detail']) {
      el(id).setAttribute('aria-pressed', String(id === mode));
      el(id).disabled = id === busy;
    }
  }
  function layout() {
    if (!img || !info) return;
    const w = info.width, h = info.height, dpr = window.devicePixelRatio || 1;
    if (zoom === 'fit') ratio = Math.max(.01, Math.min(1 / dpr, (area.clientWidth - pad * 2) / w, (area.clientHeight - pad * 2) / h));
    else if (zoom === 'actual') ratio = 1 / dpr;
    const width = Math.max(1, Math.round(w * ratio)), height = Math.max(1, Math.round(h * ratio));
    img.width = width; img.height = height;
    frame.style.width = `${width + pad * 2}px`;
    frame.style.height = `${height + pad * 2}px`;
    area.classList.toggle('pannable', width + pad * 2 > area.clientWidth || height + pad * 2 > area.clientHeight);
    el('zoom').textContent = `${Math.round(100 * ratio * dpr)}%`;
    el('fit').setAttribute('aria-pressed', String(zoom === 'fit'));
    el('actual').setAttribute('aria-pressed', String(zoom === 'actual'));
  }
  function changeZoom(next, scale = 1) {
    if (!img) return;
    const cx = (area.scrollLeft + area.clientWidth / 2) / (frame.offsetWidth || 1);
    const cy = (area.scrollTop + area.clientHeight / 2) / (frame.offsetHeight || 1);
    zoom = next;
    if (next === 'custom') {
      const maxRatio = Math.min(8 / (window.devicePixelRatio || 1), 64000 / Math.max(info.width, info.height));
      ratio = Math.min(maxRatio, Math.max(.01, ratio * scale));
    }
    layout();
    area.scrollLeft = frame.offsetWidth * cx - area.clientWidth / 2;
    area.scrollTop = frame.offsetHeight * cy - area.clientHeight / 2;
  }
  function disposePending() {
    if (pending) { pending.onload = pending.onerror = null; pending.removeAttribute('src'); pending = undefined; }
  }
  function receiveImage(message) {
    disposePending();
    const generation = ++rev;
    const next = new Image();
    pending = next;
    next.alt = message.name;
    next.draggable = false;
    next.decoding = 'async';
    next.onload = () => {
      if (generation !== rev) return;
      pending = undefined;
      if (img) img.removeAttribute('src');
      img = next;
      mode = message.mode;
      busy = undefined;
      info = { width: message.width || next.naturalWidth || 300, height: message.height || next.naturalHeight || 150 };
      frame.replaceChildren(next);
      zoom = 'fit'; area.scrollTo(0, 0); layout(); controls();
      const dimensions = `${info.width} × ${info.height}`;
      const original = message.originalWidth && (message.originalWidth !== info.width || message.originalHeight !== info.height)
        ? ` / ${message.originalWidth} × ${message.originalHeight} ${text('source', '原图')}` : '';
      const label = {
        embedded: text('Camera preview', '相机内嵌预览'), reduced: text('Reduced RAW decode', '缩小解码'),
        raw: text('Full-size RAW render · sRGB', '全尺寸 RAW 渲染 · sRGB'), 'first frame': text('First frame', '首帧'),
      }[message.kind];
      summary.textContent = `${dimensions}${original}${label ? ` · ${label}` : ''}`;
      setStatus('');
      vscode.postMessage({ type: 'rendered', mode });
    };
    next.onerror = () => {
      if (generation !== rev) return;
      disposePending(); busy = undefined; controls();
      setStatus(text('Could not load the preview into VS Code. Try closing and reopening the file.', 'VS Code 未能加载预览，请关闭文件后重开。'), true);
    };
    next.src = message.url;
  }
  window.addEventListener('message', ({ data }) => {
    if (data?.type === 'image') receiveImage(data);
    else if (data?.type === 'loading') {
      ++rev; disposePending(); busy = data.mode; controls();
      setStatus(busy === 'detail' ? text('Decoding at full size…', '正在解码原始像素…') : text('Loading preview…', '正在加载预览…'));
    } else if (data?.type === 'error') {
      ++rev; disposePending(); busy = undefined; controls();
      setStatus(data.message, true);
    }
  });
  el('fit').onclick = () => changeZoom('fit');
  el('actual').onclick = () => changeZoom('actual');
  el('plus').onclick = () => changeZoom('custom', 1.25);
  el('minus').onclick = () => changeZoom('custom', 0.8);
  for (const value of ['draft', 'detail']) {
    el(value).onclick = () => {
      if (!direct) vscode.postMessage({ type: 'quality', mode: value });
    };
  }
  new ResizeObserver(layout).observe(area);
  area.addEventListener('dblclick', event => { if (event.target === img) changeZoom(zoom === 'actual' ? 'fit' : 'actual'); });
  area.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey || !img) return;
    const step = event.shiftKey ? 140 : 44;
    const actions = {
      '0': () => changeZoom('fit'), '1': () => changeZoom('actual'),
      '+': () => changeZoom('custom', 1.25), '=': () => changeZoom('custom', 1.25), '-': () => changeZoom('custom', .8),
      ArrowLeft: () => area.scrollBy(-step, 0), ArrowRight: () => area.scrollBy(step, 0),
      ArrowUp: () => area.scrollBy(0, -step), ArrowDown: () => area.scrollBy(0, step),
    };
    if (Object.hasOwn(actions, event.key)) { event.preventDefault(); actions[event.key](); }
  });
  area.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.pointerType !== 'mouse' || !area.classList.contains('pannable') || event.target === area) return;
    drag = [event.clientX, event.clientY, area.scrollLeft, area.scrollTop];
    area.setPointerCapture(event.pointerId);
    area.classList.add('dragging');
  });
  area.addEventListener('pointermove', event => {
    if (drag) area.scrollTo(drag[2] + drag[0] - event.clientX, drag[3] + drag[1] - event.clientY);
  });
  for (const event of ['lostpointercapture', 'pointerup', 'pointercancel']) {
    area.addEventListener(event, () => { drag = undefined; area.classList.remove('dragging'); });
  }
  controls();
  setStatus(text('Loading preview…', '正在加载预览…'));
  vscode.postMessage({ type: 'ready' });
})();
