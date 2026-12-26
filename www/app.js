// Interfaz: tonalidades, bancos de pads, editor y guardado (IndexedDB + localStorage).
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTES_ES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const COLORS = ['#a78bfa', '#60a5fa', '#22d3ee', '#34d399', '#facc15', '#fb923c', '#f87171', '#f472b6', '#e5e7eb'];
const SLOTS = 12;

const $ = s => document.querySelector(s);
const settings = Object.assign({
  master: 0.85, padVol: 0.7, padBright: 0.45, padFade: 3, shimmer: false, padType: 'warm', third: 'none',
  bank_drums: 'acoustic', bank_amb: 'worship',
}, JSON.parse(localStorage.getItem('wp-settings') || '{}'));
const saveSettings = () => localStorage.setItem('wp-settings', JSON.stringify(settings));
const overrides = new Map(); // "banco:slot" -> pad editado por el usuario
let editing = false;

// ---------- IndexedDB ----------
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('worship-pads-v3', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('pads', { keyPath: 'id' });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function dbAll() { const db = await dbp; return new Promise(res => { const q = db.transaction('pads').objectStore('pads').getAll(); q.onsuccess = () => res(q.result); }); }
async function dbPut(p) { const db = await dbp; return new Promise((res, rej) => { const t = db.transaction('pads', 'readwrite'); t.objectStore('pads').put(p); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function dbDel(id) { const db = await dbp; return new Promise(res => { const t = db.transaction('pads', 'readwrite'); t.objectStore('pads').delete(id); t.oncomplete = res; }); }

// ---------- Pads ----------
const bankById = id => BANKS.find(b => b.id === id);
function defaultPad(bank, slot) {
  const id = `${bank}:${slot}`, sid = (BANK_SOUNDS[bank] || [])[slot], b = bankById(bank);
  const color = b.colors[Math.floor(slot / 3) % b.colors.length];
  if (!sid) return { id, name: '', builtin: '', mode: 'oneshot', color: COLORS[slot % COLORS.length], volume: 0.9, reverb: 0.2, fade: 0 };
  const s = SOUNDS[sid];
  return { id, name: s.name, builtin: sid, mode: s.mode, color, volume: s.vol, reverb: s.rev, fade: s.fade ?? (s.mode === 'loop' ? 2 : 0) };
}
const getPad = id => overrides.get(id) || defaultPad(...id.split(':').map((x, i) => (i ? +x : x)));
const isEmpty = p => !p.blob && !p.builtin;
const curKey = () => Engine.padKey() ?? lastKey;
let lastKey = 0;

// ---------- Pad por tonalidad ----------
function renderKeys() {
  const cur = Engine.padKey();
  $('#keys').innerHTML = NOTES.map((n, i) =>
    `<button class="key${cur === i ? ' active' : ''}" data-k="${i}">${n}<small>${NOTES_ES[i]}</small></button>`).join('');
  $('#padNow').innerHTML = cur === null ? 'Toca un tono para empezar' : `Sonando: <b>${NOTES[cur]}</b> (${NOTES_ES[cur]}) · ${Engine.PAD_TYPES[settings.padType]}`;
  document.querySelectorAll('.keyBadge').forEach(el => (el.textContent = `Tono: ${NOTES[curKey()]}`));
}
$('#keys').addEventListener('click', e => {
  const b = e.target.closest('.key'); if (!b) return;
  const k = +b.dataset.k;
  if (Engine.padKey() === k) Engine.stopPad(settings.padFade); else { Engine.startPad(k, settings.padFade); lastKey = k; }
  renderKeys(); keepAwake();
  warmBank(settings.bank_amb, true); // deja listos los sonidos "en el tono" con el tono nuevo
});
function renderChips(sel, items, current, attr) {
  $(sel).innerHTML = items.map(([v, label]) => `<button data-${attr}="${v}" class="${v === current ? 'sel' : ''}">${label}</button>`).join('');
}
function renderPadOptions() {
  renderChips('#padTypes', Object.entries(Engine.PAD_TYPES), settings.padType, 'v');
  renderChips('#thirds', [['none', 'Raíz + 5ª'], ['major', 'Mayor'], ['minor', 'Menor']], settings.third, 'v');
}
const restartPad = () => { const k = Engine.padKey(); if (k !== null) Engine.startPad(k, Math.min(2, settings.padFade)); renderKeys(); };
$('#padTypes').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  settings.padType = Engine.S.padType = b.dataset.v; saveSettings(); renderPadOptions(); restartPad();
});
$('#thirds').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  settings.third = Engine.S.third = b.dataset.v; saveSettings(); renderPadOptions(); restartPad();
});

function bindRange(id, key, fn, label) {
  const el = $(id); el.value = settings[key];
  const show = () => label && ($(label).textContent = `${settings[key]} s`);
  show();
  el.addEventListener('input', () => { settings[key] = +el.value; fn && fn(+el.value); show(); saveSettings(); });
}
bindRange('#masterVol', 'master', v => Engine.setMaster(v));
bindRange('#padVol', 'padVol', v => Engine.setPadVol(v));
bindRange('#padBright', 'padBright', v => Engine.setBright(v));
bindRange('#padFade', 'padFade', null, '#padFadeVal');
$('#shimmer').checked = settings.shimmer;
$('#shimmer').addEventListener('change', e => { settings.shimmer = e.target.checked; Engine.setShimmer(settings.shimmer); saveSettings(); });
Object.assign(Engine.S, { master: settings.master, padVol: settings.padVol, padBright: settings.padBright,
  shimmer: settings.shimmer, padType: settings.padType, third: settings.third });

// ---------- Bancos (Batería y Ambiente) ----------
const GRIDS = { drums: '#gridDrums', amb: '#grid' };
const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function renderBanks(tab) {
  const playingBanks = new Set(Engine.playingIds().map(id => String(id).split(':')[0]));
  $(`#banks-${tab}`).innerHTML = BANKS.filter(b => b.tab === tab).map(b =>
    `<button data-bank="${b.id}" class="${b.id === settings['bank_' + tab] ? 'sel' : ''}">${b.name}${playingBanks.has(b.id) ? ' <i class="dot"></i>' : ''}</button>`).join('');
}
function renderGrid(tab) {
  if (!tab) return ['drums', 'amb'].forEach(renderGrid);
  const bank = settings['bank_' + tab];
  $(GRIDS[tab]).innerHTML = Array.from({ length: SLOTS }, (_, s) => {
    const p = getPad(`${bank}:${s}`);
    const keyed = p.builtin && !p.blob && SOUNDS[p.builtin]?.key;
    return isEmpty(p)
      ? `<button class="pad empty" data-id="${p.id}" style="--c:${p.color}">+ Asignar sonido</button>`
      : `<button class="pad${Engine.isPlaying(p.id) && p.mode === 'loop' ? ' playing' : ''}" data-id="${p.id}" style="--c:${p.color}">
           <span class="mode">${p.mode === 'loop' ? '∞' : ''}${keyed ? '♪' : ''}</span>${escapeHtml(p.name || 'Pad ' + (s + 1))}</button>`;
  }).join('');
  renderBanks(tab);
}
function refreshStates() {
  document.querySelectorAll('.pad[data-id]').forEach(el => {
    const p = getPad(el.dataset.id);
    el.classList.toggle('playing', p.mode === 'loop' && Engine.isPlaying(p.id));
  });
  renderBanks('drums'); renderBanks('amb');
}
Engine.onEnd = () => refreshStates();

// Pre-genera en segundo plano los sonidos del banco visible para que el primer toque sea instantáneo
let warmQueue = [], warming = false;
function warmBank(bank, onlyKeyed = false) {
  if (!Engine.S || !audioStarted) return;
  for (let s = 0; s < SLOTS; s++) {
    const p = getPad(`${bank}:${s}`);
    if (p.blob ? p.blob.size <= 3 * 1024 * 1024 : (p.builtin && (!onlyKeyed || SOUNDS[p.builtin]?.key))) warmQueue.push(p);
  }
  if (!warming) pump();
}
function pump() {
  const p = warmQueue.shift(); if (!p) { warming = false; return; }
  warming = true; Engine.warm(p, curKey()).catch(() => {}).finally(() => setTimeout(pump, 20));
}

for (const tab of ['drums', 'amb']) {
  $(`#banks-${tab}`).addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    settings['bank_' + tab] = b.dataset.bank; saveSettings(); renderGrid(tab); warmBank(b.dataset.bank);
  });
  const g = $(GRIDS[tab]);
  let pressTimer = null, longPressed = false;
  // Suena al TOCAR (pointerdown), no al soltar: más rápido, y permite varios dedos a la vez
  g.addEventListener('pointerdown', e => {
    const b = e.target.closest('.pad'); if (!b) return;
    const p = getPad(b.dataset.id);
    longPressed = false; clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { longPressed = true; openEditor(getPad(b.dataset.id)); }, 700);
    if (editing || isEmpty(p)) return;
    const choke = !p.blob && SOUNDS[p.builtin]?.choke;
    if (choke) for (let s = 0; s < SLOTS; s++) { const o = getPad(`${p.id.split(':')[0]}:${s}`); if (o.builtin === choke) Engine.stopSound(o.id, 0.04); }
    Engine.trigger(p, curKey()).then(refreshStates);
    keepAwake();
    if (p.mode === 'oneshot') { b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash'); }
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => g.addEventListener(ev, () => clearTimeout(pressTimer)));
  g.addEventListener('click', e => {
    const b = e.target.closest('.pad'); if (!b || longPressed) return;
    const p = getPad(b.dataset.id);
    if (editing || isEmpty(p)) openEditor(p);
  });
  g.addEventListener('contextmenu', e => e.preventDefault());
}

// ---------- Editor ----------
let draft = null;
$('#edBuiltin').innerHTML = '<option value="">— ninguno —</option>' + BANKS.filter(b => BANK_SOUNDS[b.id]).map(b =>
  `<optgroup label="${b.name}">${BANK_SOUNDS[b.id].map(id => `<option value="${id}">${SOUNDS[id].name}${SOUNDS[id].key ? ' ♪' : ''}</option>`).join('')}</optgroup>`).join('');
const soundNames = () => Object.values(SOUNDS).map(s => s.name);
function openEditor(p) {
  draft = { ...p };
  $('#edName').value = draft.name;
  $('#edMode').value = draft.mode;
  $('#edVol').value = draft.volume; $('#edRev').value = draft.reverb; $('#edFade').value = draft.fade;
  $('#edBuiltin').value = draft.blob ? '' : (draft.builtin || '');
  $('#edColors').innerHTML = COLORS.map(c => `<button data-c="${c}" style="--c:${c}" class="${c === draft.color ? 'sel' : ''}"></button>`).join('');
  $('#edFile').value = '';
  $('#edReset').style.display = overrides.has(p.id) ? '' : 'none';
  updateEditorInfo();
  $('#editor').classList.remove('hidden');
}
function updateEditorInfo() {
  $('#edFadeVal').textContent = `${draft.fade} s`;
  $('#edSrc').textContent = draft.blob ? `Archivo: ${draft.fileName}` : draft.builtin ? `Incluido: ${SOUNDS[draft.builtin].name}` : 'Sin sonido asignado';
}
$('#edColors').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  draft.color = b.dataset.c; [...$('#edColors').children].forEach(x => x.classList.toggle('sel', x === b));
});
$('#edMode').addEventListener('change', e => { draft.mode = e.target.value; });
$('#edVol').addEventListener('input', e => { draft.volume = +e.target.value; });
$('#edRev').addEventListener('input', e => { draft.reverb = +e.target.value; });
$('#edFade').addEventListener('input', e => { draft.fade = +e.target.value; updateEditorInfo(); });
$('#edFile').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  draft.blob = f; draft.fileName = f.name; draft.builtin = '';
  if (!draft.name || soundNames().includes(draft.name)) draft.name = f.name.replace(/\.[^.]+$/, '').slice(0, 18);
  $('#edName').value = draft.name; $('#edBuiltin').value = '';
  if (f.size > 6 * 1024 * 1024) { draft.mode = 'loop'; $('#edMode').value = 'loop'; }
  updateEditorInfo();
});
$('#edBuiltin').addEventListener('change', e => {
  const v = e.target.value; draft.builtin = v; delete draft.blob; delete draft.fileName;
  if (v) {
    const s = SOUNDS[v];
    if (!draft.name || soundNames().includes(draft.name)) { draft.name = s.name; $('#edName').value = draft.name; }
    Object.assign(draft, { mode: s.mode, volume: s.vol, reverb: s.rev, fade: s.fade ?? (s.mode === 'loop' ? 2 : 0) });
    $('#edMode').value = draft.mode; $('#edVol').value = draft.volume; $('#edRev').value = draft.reverb; $('#edFade').value = draft.fade;
  }
  updateEditorInfo();
});
$('#edTest').addEventListener('click', async () => {
  const test = { ...draft, id: 'test' };
  if (isEmpty(test)) return;
  if (Engine.isPlaying('test')) return Engine.stopSound('test', 0.3);
  await Engine.trigger({ ...test, mode: 'oneshot' }, curKey());
});
$('#edClear').addEventListener('click', () => {
  Object.assign(draft, { name: '', builtin: '', mode: 'oneshot' }); delete draft.blob; delete draft.fileName;
  $('#edName').value = ''; $('#edBuiltin').value = ''; $('#edMode').value = 'oneshot'; updateEditorInfo();
});
function closeEditor() { Engine.stopSound('test', 0.2); $('#editor').classList.add('hidden'); draft = null; }
$('#edCancel').addEventListener('click', closeEditor);
$('#editor').addEventListener('click', e => { if (e.target.id === 'editor') closeEditor(); });
$('#edSave').addEventListener('click', async () => {
  draft.name = $('#edName').value.trim();
  Engine.stopSound(draft.id, 0.3);
  try { await dbPut(draft); } catch (err) { alert('No se pudo guardar: ' + err.message); return; }
  overrides.set(draft.id, draft); Engine.clearFileCache();
  closeEditor(); renderGrid();
});
$('#edReset').addEventListener('click', async () => {
  Engine.stopSound(draft.id, 0.3);
  await dbDel(draft.id); overrides.delete(draft.id); Engine.clearFileCache();
  closeEditor(); renderGrid();
});

// ---------- General ----------
$('#editToggle').addEventListener('click', () => {
  editing = !editing; document.body.classList.toggle('editing', editing);
  $('#editToggle').classList.toggle('on', editing); $('#editToggle').textContent = editing ? 'Listo' : 'Editar';
  document.querySelectorAll('.sfxHint').forEach(h => h.innerHTML = editing
    ? 'Toca un pad para cambiar su sonido, nombre, color o modo.'
    : 'Toca <b>Editar</b> (o mantén presionado un pad) para poner tu propio sonido. ♪ = suena en el tono elegido.');
  if (editing && document.querySelector('#tab-pad.active')) showTab('tab-drums');
});
$('#stopAll').addEventListener('click', () => { Engine.stopAll(2); renderKeys(); setTimeout(refreshStates, 50); });
function showTab(id) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === id));
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === id));
}
document.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('button'); b && showTab(b.dataset.tab); });

// Pantalla encendida mientras suena (para que no se corte en pleno culto)
let wakeLock = null;
async function keepAwake() { try { if (!wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.onrelease = () => { wakeLock = null; }; } } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
let audioStarted = false;
document.addEventListener('pointerdown', () => {
  Engine.ensure(); audioStarted = true;
  setTimeout(() => { warmBank(settings.bank_drums); warmBank(settings.bank_amb); }, 300);
}, { once: true, capture: true });

(async () => {
  (await dbAll()).forEach(p => overrides.set(p.id, p));
  renderKeys(); renderPadOptions(); renderGrid();
})();
