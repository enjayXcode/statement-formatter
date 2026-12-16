import { formatStatement, detectType, TYPES } from './formatter.js';

const $ = (id) => document.getElementById(id);
const isTauri = typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;

// ---------------------------------------------------------------- state
let items = []; // { id, name, raw, type: ''|'ONLINE'|..., result }
let activeId = null;
let nextId = 1;

const active = () => items.find((i) => i.id === activeId) || null;
const fmt = (n) => Number(n).toLocaleString('en-US');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function recompute(item) {
  item.result = item.raw.trim() ? formatStatement(item.raw, item.type ? { type: item.type } : {}) : null;
}

function addItem(name, raw) {
  const item = { id: nextId++, name, raw, type: '', result: null };
  recompute(item);
  items.push(item);
  activeId = item.id;
  return item;
}

// ---------------------------------------------------------------- rendering
function renderQueue() {
  document.querySelector('.body').classList.toggle('no-queue', items.length <= 1);
  $('queue').innerHTML = items
    .map((it) => {
      const r = it.result;
      const cls = !r ? 'none' : r.errors.length ? 'err' : r.warnings.length ? 'warn' : '';
      const sub = !r ? 'Empty' : r.errors.length ? 'Needs attention' : `${TYPES[r.type].label} · ${r.summary.lineCount - 2} txns`;
      return `<li class="q-item ${it.id === activeId ? 'active' : ''}" data-id="${it.id}">
        <span class="q-dot ${cls}"></span>
        <span class="q-text"><div class="q-name">${esc(it.name)}</div><div class="q-sub">${esc(sub)}</div></span>
        <button class="q-x" data-x="${it.id}" title="Remove" aria-label="Remove">×</button></li>`;
    })
    .join('');
}

function renderOutput(it) {
  const out = $('out');
  const r = it && it.result;
  if (!r || !r.lines.length) {
    out.innerHTML = '<span class="empty">The formatted statement appears here as soon as you paste or open one.</span>';
    return;
  }
  out.innerHTML = r.lines
    .map((l) => {
      let html = '', pos = 0;
      for (const p of l.parts) {
        html += esc(l.text.slice(pos, p.s)) + `<span class="p-${p.cls}">${esc(l.text.slice(p.s, p.e))}</span>`;
        pos = p.e;
      }
      return `<span class="ln">${html}${esc(l.text.slice(pos))}</span>`;
    })
    .join('');
}

function render({ keepRaw = false } = {}) {
  const it = active();
  if (!keepRaw) $('raw').value = it ? it.raw : '';
  renderQueue();
  renderOutput(it);

  const r = it && it.result;
  const detected = it && it.raw.trim() ? detectType(it.raw) : null;
  document.querySelectorAll('.type').forEach((b) => {
    const t = b.dataset.type;
    b.classList.toggle('selected', it ? (it.type ? it.type === t : t === '') : t === '');
    b.classList.toggle('detected', !!it && !it.type && !!detected && detected === t);
  });

  $('raw-meta').textContent = it && it.raw.trim() ? `${it.raw.split(/\r\n|\n|\r/).filter((l) => l.trim()).length} lines` : '';
  $('out-meta').textContent = r && r.fileName ? r.fileName : '';

  const msgs = [];
  if (r) {
    r.errors.forEach((m) => msgs.push(`<div class="msg err">${esc(m)}</div>`));
    r.warnings.slice(0, 4).forEach((m) => msgs.push(`<div class="msg warn">${esc(m)}</div>`));
    if (r.warnings.length > 4) msgs.push(`<div class="msg more">+ ${r.warnings.length - 4} more warnings</div>`);
  }
  $('messages').innerHTML = msgs.join('');

  const s = r && r.summary;
  $('chips').innerHTML = s
    ? [
        `<span class="chip"><b>${TYPES[r.type].label}</b></span>`,
        `<span class="chip">Opening <b>${fmt(s.opening)}</b></span>`,
        `<span class="chip">${s.credits} credits <b>${fmt(s.creditTotal)}</b></span>`,
        `<span class="chip">${s.debits} debit${s.debits === 1 ? '' : 's'} <b>${fmt(s.debitTotal)}</b></span>`,
        `<span class="chip">Closing <b>${fmt(s.closing)}</b></span>`,
        r.warnings.length ? '' : `<span class="chip ok">Balances reconcile ✓</span>`,
      ].join('')
    : '';

  const ok = !!r && !r.errors.length;
  $('btn-copy').disabled = !ok;
  $('btn-save').disabled = !ok;
  const okCount = items.filter((i) => i.result && !i.result.errors.length).length;
  $('btn-save-all').disabled = okCount === 0;
  $('btn-save-all').textContent = okCount > 1 ? `Save all (${okCount})` : 'Save all';
}

// ---------------------------------------------------------------- toast
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2400);
}

// ---------------------------------------------------------------- file I/O
async function readFiles(fileList) {
  const files = [...fileList].filter((f) => /\.(txt|dat|prn|csv)$/i.test(f.name) || f.type.startsWith('text'));
  if (!files.length) return toast('Please choose .txt statement files');
  for (const f of files) addItem(f.name.replace(/\.txt$/i, ''), await f.text());
  render();
}

function browserDownload(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function saveOne(it) {
  const r = it.result;
  if (!isTauri) { browserDownload(r.fileName, r.text); return toast(`Downloaded ${r.fileName}`); }
  const { save } = await import('@tauri-apps/plugin-dialog');
  const { invoke } = await import('@tauri-apps/api/core');
  const path = await save({ defaultPath: r.fileName, filters: [{ name: 'Text file', extensions: ['txt'] }] });
  if (!path) return;
  await invoke('save_text', { path, contents: r.text });
  toast(`Saved ${r.fileName}`);
}

async function saveAll() {
  const ready = items.filter((i) => i.result && !i.result.errors.length);
  if (!ready.length) return;
  if (!isTauri) {
    ready.forEach((i, n) => setTimeout(() => browserDownload(i.result.fileName, i.result.text), n * 250));
    return toast(`Downloading ${ready.length} file${ready.length > 1 ? 's' : ''}`);
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const { invoke } = await import('@tauri-apps/api/core');
  const dir = await open({ directory: true, title: 'Choose where to save the formatted statements' });
  if (!dir) return;
  const used = new Set();
  const names = [];
  for (const i of ready) {
    let name = i.result.fileName;
    if (used.has(name)) name = name.replace(/\.txt$/, `-${i.id}.txt`);
    used.add(name);
    await invoke('save_text_in_dir', { dir, name, contents: i.result.text });
    names.push(name);
  }
  toast(`Saved ${names.length} file${names.length > 1 ? 's' : ''}`);
}

// ---------------------------------------------------------------- events
$('raw').addEventListener('input', (e) => {
  let it = active();
  if (!it) it = addItem('Pasted statement', '');
  it.raw = e.target.value;
  it.name = it.name === 'Pasted statement' || !it.name ? 'Pasted statement' : it.name;
  recompute(it);
  render({ keepRaw: true });
});

document.querySelectorAll('.type').forEach((b) =>
  b.addEventListener('click', () => {
    let it = active();
    if (!it) it = addItem('Pasted statement', '');
    it.type = b.dataset.type;
    recompute(it);
    render({ keepRaw: true });
  }),
);

$('queue').addEventListener('click', (e) => {
  const x = e.target.closest('[data-x]');
  if (x) {
    const id = +x.dataset.x;
    items = items.filter((i) => i.id !== id);
    if (activeId === id) activeId = items.length ? items[items.length - 1].id : null;
    return render();
  }
  const li = e.target.closest('.q-item');
  if (li) { activeId = +li.dataset.id; render(); }
});

$('btn-clear').addEventListener('click', () => { items = []; activeId = null; render(); });
$('btn-open').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', async (e) => { await readFiles(e.target.files); e.target.value = ''; });

$('btn-paste').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) return toast('The clipboard is empty');
    addItem('Pasted statement', text);
    render();
  } catch { $('raw').focus(); toast('Press Ctrl+V in the box to paste'); }
});

$('btn-copy').addEventListener('click', async () => {
  const it = active();
  if (!it || !it.result) return;
  try { await navigator.clipboard.writeText(it.result.text); toast('Copied to clipboard'); }
  catch { toast('Copy failed'); }
});
$('btn-save').addEventListener('click', () => { const it = active(); if (it && it.result) saveOne(it).catch((e) => toast(String(e))); });
$('btn-save-all').addEventListener('click', () => saveAll().catch((e) => toast(String(e))));

// Theme
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch {}
}
try { setTheme(localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')); } catch {}
$('btn-theme').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

// Drag and drop
let depth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; $('drop').classList.add('on'); });
window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').classList.remove('on'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault(); depth = 0; $('drop').classList.remove('on');
  if (e.dataTransfer && e.dataTransfer.files.length) await readFiles(e.dataTransfer.files);
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === 'o') { e.preventDefault(); $('file-input').click(); }
  if (k === 's') { e.preventDefault(); const b = e.shiftKey ? $('btn-save-all') : $('btn-save'); if (!b.disabled) b.click(); }
  if (k === 'c' && e.shiftKey) { e.preventDefault(); if (!$('btn-copy').disabled) $('btn-copy').click(); }
});

render();
