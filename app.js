{
const $ = id => document.getElementById(id);
const say = text => { $('status').textContent = text; };

/* 1. Browser storage: a tiny key/value store on IndexedDB */
const dbReady = new Promise((ok, fail) => {
  const req = indexedDB.open('turbo-web', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('kv');
  req.onsuccess = () => ok(req.result);
  req.onerror = () => fail(req.error);
});
async function store(key, value) {           // no value = read, value = write
  const db = await dbReady;
  return new Promise((ok, fail) => {
    const writing = value !== undefined;
    const tx = db.transaction('kv', writing ? 'readwrite' : 'readonly');
    const table = tx.objectStore('kv');
    const req = writing ? table.put(value, key) : table.get(key);
    tx.oncomplete = () => ok(req.result);
    tx.onabort = () => fail(tx.error);
  });
}

/* 2. The emulator */
let player, running = false, saving = null;
const emulatorReady = new Promise(ok => {
  player = Dos($('dos'), {
    pathPrefix: new URL('vendor/js-dos/emulators/', location.href).href,
    autoStart: false,
    kiosk: true,                   // hide js-dos's own menus
    renderAspect: '4/3',
    fsChanges: { local: false },   // we do our own saving
    onEvent: event => { if (event === 'emu-ready') ok(); }
  });
});

/* 3. Copy C:\WORK out of the emulator into browser storage */
const SKIP = /\.(OBJ|EXE|BAK|SWP|MAP|TDS)$/i;
async function readWork() {
  const root = await player.editor.tree();
  const work = root.nodes?.find(n => n.name.toUpperCase() === 'WORK');
  if (!work) throw new Error('C:\\WORK not found');  // never overwrite saves with nothing
  const files = [];
  for (const node of work.nodes || []) {
    if (node.nodes || SKIP.test(node.name)) continue;
    const path = `WORK/${node.name}`;
    files.push({ path, contents: await player.editor.readFile(path) });
  }
  return files;
}
function save() {
  if (!running) return Promise.resolve();
  saving ??= readWork()
    .then(async files => {
      await store('work', files);
      say(`Saved ${files.length} file(s) at ${new Date().toLocaleTimeString()}`);
    })
    .finally(() => { saving = null; });
  return saving;
}
setInterval(() => save().catch(e => say(`Autosave failed: ${e.message}`)), 3000);

/* 4. Start DOS from ./tc.jsdos and put the saved files back */
async function boot() {
  running = false;
  say('Loading Turbo C++…');
  const res = await fetch('./tc.jsdos', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not load tc.jsdos (${res.status})`);
  const bundle = new Uint8Array(await res.arrayBuffer());
  say('Starting DOS…');
  await emulatorReady;
  await player.editor.open(bundle, { discardChanges: true });
  await player.editor.start();
  const saved = await store('work');
  if (saved?.length) {
    await player.editor.files(saved);
    await player.editor.restart();   // reboot so DOS sees the restored files
  }
  running = true;
  nudgeResize();
  say('Running. Press F2 in Turbo C++ to save your file.');
}

/* 5. Import and export */
const toDosLines = bytes => Uint8Array.from([...bytes].flatMap(
  (b, i) => b === 10 && bytes[i - 1] !== 13 ? [13, 10] : [b]));

async function importFiles(list) {
  const incoming = [];
  for (const file of list) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const entries = /\.zip$/i.test(file.name)
      ? Object.entries(fflate.unzipSync(bytes)) : [[file.name, bytes]];
    for (const [original, data] of entries) {
      const name = original.toUpperCase();
      if (!/^[A-Z0-9_-]{1,8}(\.[A-Z0-9]{1,3})?$/.test(name))
        throw new Error(`Rename "${original}" to a DOS name such as LAB1.C`);
      const contents = /\.(C|CPP|H|TXT)$/.test(name) ? toDosLines(data) : data;
      incoming.push({ path: `WORK/${name}`, contents });
    }
  }
  await save();
  const wasRunning = running;
  running = false;                 // stop autosave from undoing the import
  const all = new Map((await store('work') || []).map(f => [f.path, f]));
  incoming.forEach(f => all.set(f.path, f));
  await store('work', [...all.values()]);
  if (wasRunning) await boot();
  else say(`Imported ${incoming.length} file(s). Click Restart to load.`);
}

async function exportFiles() {
  await save();
  const files = await store('work') || [];
  if (!files.length) return say('Nothing to export yet.');
  const zip = fflate.zipSync(Object.fromEntries(files.map(f => [f.path.slice(5), f.contents])));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([zip]));
  link.download = 'turbo-work.zip';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/* 6. Viewport sizing, canvas fit/stretch, shortcuts & keyboards */
const dosEl = $('dos');
const stretchBtn = $('toggle-stretch');
let stretchMode = false;
let cachedCanvas = null;

function getDosTarget() {
  if (!cachedCanvas || !cachedCanvas.isConnected) {
    cachedCanvas = dosEl?.querySelector('canvas') || null;
  }
  return cachedCanvas || dosEl;
}

function fitCanvas() {
  if (!dosEl) return;
  const dosRect = dosEl.getBoundingClientRect();
  const w = Math.floor(dosRect.width);
  const h = Math.floor(dosRect.height);
  if (w < 10 || h < 10) return;

  const canvas = dosEl.querySelector('canvas');
  if (!canvas) return;
  cachedCanvas = canvas;

  // Keep intermediate js-dos wrappers full-size without overriding their display mode
  let node = canvas.parentElement;
  while (node && node !== dosEl) {
    if (node.style.width !== '100%') node.style.width = '100%';
    if (node.style.height !== '100%') node.style.height = '100%';
    if (node.style.maxWidth !== '100%') node.style.maxWidth = '100%';
    if (node.style.maxHeight !== '100%') node.style.maxHeight = '100%';
    if (node.style.minWidth !== '0') node.style.minWidth = '0';
    if (node.style.minHeight !== '0') node.style.minHeight = '0';
    if (node.style.overflow !== 'visible') node.style.overflow = 'visible';
    node = node.parentElement;
  }

  let cw = w, ch = h;
  if (!stretchMode) {
    if (w / h >= 4 / 3) {
      ch = h;
      cw = Math.min(w, Math.round((h * 4) / 3));
    } else {
      cw = w;
      ch = Math.min(h, Math.round((w * 3) / 4));
    }
  }

  const set = (prop, val) => {
    if (canvas.style.getPropertyValue(prop) !== val) {
      canvas.style.setProperty(prop, val, 'important');
    }
  };

  set('position', 'absolute');
  set('margin', '0');
  set('transform', 'none');
  set('right', 'auto');
  set('bottom', 'auto');

  // Center strictly against #dos regardless of where js-dos's wrappers sit
  const op = canvas.offsetParent || dosEl;
  const opRect = op.getBoundingClientRect();
  const left = Math.round(dosRect.left + (w - cw) / 2 - (opRect.left + op.clientLeft));
  const top  = Math.round(dosRect.top  + (h - ch) / 2 - (opRect.top + op.clientTop));

  set('width', `${cw}px`);
  set('height', `${ch}px`);
  set('left', `${left}px`);
  set('top', `${top}px`);
}

function syncViewport() {
  const h = Math.round(window.visualViewport?.height || window.innerHeight);
  if (h > 0) {
    document.documentElement.style.setProperty('--app-h', `${h}px`);
  }
  fitCanvas();
}

function nudgeResize() {
  syncViewport();
  [80, 220, 450, 750].forEach(ms => setTimeout(() => {
    syncViewport();
    dispatchEvent(new Event('resize'));
  }, ms));
}

const KEY_INFO = {
  F1:         { key: 'F1',         code: 'F1',          keyCode: 112 },
  F2:         { key: 'F2',         code: 'F2',          keyCode: 113 },
  F3:         { key: 'F3',         code: 'F3',          keyCode: 114 },
  F4:         { key: 'F4',         code: 'F4',          keyCode: 115 },
  F5:         { key: 'F5',         code: 'F5',          keyCode: 116 },
  F6:         { key: 'F6',         code: 'F6',          keyCode: 117 },
  F7:         { key: 'F7',         code: 'F7',          keyCode: 118 },
  F8:         { key: 'F8',         code: 'F8',          keyCode: 119 },
  F9:         { key: 'F9',         code: 'F9',          keyCode: 120 },
  F10:        { key: 'F10',        code: 'F10',         keyCode: 121 },
  Escape:     { key: 'Escape',     code: 'Escape',      keyCode: 27  },
  Enter:      { key: 'Enter',      code: 'Enter',       keyCode: 13  },
  Tab:        { key: 'Tab',        code: 'Tab',         keyCode: 9   },
  Backspace:  { key: 'Backspace',  code: 'Backspace',   keyCode: 8   },
  Insert:     { key: 'Insert',     code: 'Insert',      keyCode: 45  },
  Delete:     { key: 'Delete',     code: 'Delete',      keyCode: 46  },
  Home:       { key: 'Home',       code: 'Home',        keyCode: 36  },
  End:        { key: 'End',        code: 'End',         keyCode: 35  },
  PageUp:     { key: 'PageUp',     code: 'PageUp',      keyCode: 33  },
  PageDown:   { key: 'PageDown',   code: 'PageDown',    keyCode: 34  },
  Pause:      { key: 'Pause',      code: 'Pause',       keyCode: 19  },
  ArrowUp:    { key: 'ArrowUp',    code: 'ArrowUp',     keyCode: 38  },
  ArrowDown:  { key: 'ArrowDown',  code: 'ArrowDown',   keyCode: 40  },
  ArrowLeft:  { key: 'ArrowLeft',  code: 'ArrowLeft',   keyCode: 37  },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight',  keyCode: 39  },
  Control:    { key: 'Control',    code: 'ControlLeft', keyCode: 17  },
  Alt:        { key: 'Alt',        code: 'AltLeft',     keyCode: 18  },
  Shift:      { key: 'Shift',      code: 'ShiftLeft',   keyCode: 16  }
};
const PLAIN_MAP = {
  ' ': ['Space', 32], '-': ['Minus', 189], '=': ['Equal', 187],
  '[': ['BracketLeft', 219], ']': ['BracketRight', 221],
  '\\': ['Backslash', 220], ';': ['Semicolon', 186],
  "'": ['Quote', 222], ',': ['Comma', 188], '.': ['Period', 190],
  '/': ['Slash', 191], '`': ['Backquote', 192]
};
const SHIFTED_MAP = {
  '!': ['Digit1', 49], '@': ['Digit2', 50], '#': ['Digit3', 51],
  '$': ['Digit4', 52], '%': ['Digit5', 53], '^': ['Digit6', 54],
  '&': ['Digit7', 55], '*': ['Digit8', 56], '(': ['Digit9', 57],
  ')': ['Digit0', 48], '_': ['Minus', 189], '+': ['Equal', 187],
  '{': ['BracketLeft', 219], '}': ['BracketRight', 221],
  '|': ['Backslash', 220], ':': ['Semicolon', 186],
  '"': ['Quote', 222], '<': ['Comma', 188], '>': ['Period', 190],
  '?': ['Slash', 191], '~': ['Backquote', 192]
};
const SMART_QUOTES = { '“': '"', '”': '"', '‘': "'", '’': "'" };

function charToKey(rawCh) {
  const ch = SMART_QUOTES[rawCh] || rawCh;
  if (ch === '\n' || ch === '\r') return { info: KEY_INFO.Enter, shift: false };
  if (ch === '\t') return { info: KEY_INFO.Tab, shift: false };
  if (/^[a-z]$/.test(ch)) {
    const up = ch.toUpperCase();
    return { info: { key: ch, code: `Key${up}`, keyCode: up.charCodeAt(0) }, shift: false };
  }
  if (/^[A-Z]$/.test(ch)) {
    return { info: { key: ch, code: `Key${ch}`, keyCode: ch.charCodeAt(0) }, shift: true };
  }
  if (/^[0-9]$/.test(ch)) {
    return { info: { key: ch, code: `Digit${ch}`, keyCode: ch.charCodeAt(0) }, shift: false };
  }
  if (PLAIN_MAP[ch]) {
    const [code, keyCode] = PLAIN_MAP[ch];
    return { info: { key: ch, code, keyCode }, shift: false };
  }
  if (SHIFTED_MAP[ch]) {
    const [code, keyCode] = SHIFTED_MAP[ch];
    return { info: { key: ch, code, keyCode }, shift: true };
  }
  return null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const kbInput = $('kb-input');
const keyQueue = [];
let keyDraining = false;

const dispatchKey = (target, type, info, ctrl = false, alt = false, shift = false) =>
  target.dispatchEvent(new KeyboardEvent(type, {
    key: info.key, code: info.code, keyCode: info.keyCode, which: info.keyCode,
    ctrlKey: ctrl, altKey: alt, shiftKey: shift, bubbles: true, cancelable: true
  }));

/* Dispatches immediately when idle and uses short holds for snappy typing */
async function drainKeys() {
  if (keyDraining) return;
  keyDraining = true;
  try {
    while (keyQueue.length) {
      const { info, ctrl, alt, shift, holdMs } = keyQueue.shift();
      if (!info || !running) continue;
      const target = getDosTarget();
      if (!target) continue;

      if (document.activeElement !== kbInput && document.activeElement !== target) {
        target.focus?.({ preventScroll: true });
      }

      const hasMod = ctrl || alt || shift;
      if (ctrl)  dispatchKey(target, 'keydown', KEY_INFO.Control, true, alt, shift);
      if (alt)   dispatchKey(target, 'keydown', KEY_INFO.Alt, ctrl, true, shift);
      if (shift) dispatchKey(target, 'keydown', KEY_INFO.Shift, ctrl, alt, true);
      if (hasMod) await sleep(8);

      dispatchKey(target, 'keydown', info, ctrl, alt, shift);
      await sleep(holdMs);
      dispatchKey(target, 'keyup', info, ctrl, alt, shift);

      if (hasMod) {
        await sleep(6);
        if (shift) dispatchKey(target, 'keyup', KEY_INFO.Shift, ctrl, alt, false);
        if (alt)   dispatchKey(target, 'keyup', KEY_INFO.Alt, ctrl, false, false);
        if (ctrl)  dispatchKey(target, 'keyup', KEY_INFO.Control, false, false, false);
      }
      if (keyQueue.length) await sleep(4);
    }
  } catch {}
  finally {
    keyDraining = false;
    if (keyQueue.length) drainKeys();
  }
}

function queueKey(info, ctrl = false, alt = false, shift = false, holdMs = 14) {
  if (!info || !running) return;
  keyQueue.push({ info, ctrl, alt, shift, holdMs });
  drainKeys();
}

function sendKey(keyName, ctrl = false, alt = false) {
  queueKey(KEY_INFO[keyName], ctrl, alt, false, 45);
}

/* Phone software keyboard bridge */
const openKbBtn = $('open-kb');
const SENTINEL = 'x';
let prevKb = SENTINEL;

function resetKb() {
  if (!kbInput) return;
  kbInput.value = SENTINEL;
  prevKb = SENTINEL;
  try { kbInput.setSelectionRange(SENTINEL.length, SENTINEL.length); } catch {}
}
resetKb();

function openPhoneKb() {
  if (!kbInput) return;
  if (document.activeElement === kbInput && (!osk || osk.hidden)) {
    kbInput.blur();
    return;
  }
  setOskOpen(false);
  resetKb();
  kbInput.focus({ preventScroll: true });
}

if (openKbBtn && kbInput) {
  openKbBtn.onmousedown = e => e.preventDefault();
  openKbBtn.onclick = openPhoneKb;

  kbInput.onfocus = () => {
    openKbBtn.setAttribute('aria-pressed', 'true');
    nudgeResize();
  };
  kbInput.onblur = () => {
    openKbBtn.setAttribute('aria-pressed', 'false');
    nudgeResize();
  };

  kbInput.onkeydown = e => {
    if (e.key === 'Tab' || e.key === 'Escape' || e.key.startsWith('Arrow')) {
      e.preventDefault();
      sendKey(e.key);
    }
  };

  kbInput.oninput = e => {
    const val = kbInput.value;
    if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
      queueKey(KEY_INFO.Enter, false, false, false, 14);
      resetKb();
      return;
    }
    if (e.inputType === 'deleteContentBackward' && val === prevKb) {
      queueKey(KEY_INFO.Backspace, false, false, false, 14);
      return;
    }

    let common = 0;
    const minLen = Math.min(prevKb.length, val.length);
    while (common < minLen && prevKb[common] === val[common]) common++;

    const removed = prevKb.length - common;
    const added = val.slice(common);

    for (let i = 0; i < removed; i++) queueKey(KEY_INFO.Backspace, false, false, false, 14);
    for (const ch of added) {
      const mapped = charToKey(ch);
      if (mapped) queueKey(mapped.info, false, false, mapped.shift, 14);
    }

    prevKb = val;
    if (!e.isComposing && (val.length === 0 || val.length > 16)) resetKb();
  };

  kbInput.oncompositionend = () => {
    if (kbInput.value.length === 0 || kbInput.value.length > 16) resetKb();
  };
}

/* Built-in coding keyboard (all C/C++ characters, sticky modifiers, Fn/Nav keys) */
const osk = $('osk');
const oskBtn = $('toggle-osk');
const DIGIT_SHIFT = {
  '1': '!', '2': '@', '3': '#', '4': '$', '5': '%',
  '6': '^', '7': '&', '8': '*', '9': '(', '0': ')'
};
const CODING_SYMBOLS = [
  '#', '<', '>', '(', ')', '{', '}', '[', ']', ';', ':', '"', "'",
  '&', '|', '!', '=', '+', '-', '*', '/', '%', '\\', '_', ',', '.',
  '^', '~', '?', '`', '@', '$'
];
const FN_NAV_KEYS = [
  ['Esc', 'Escape'], ['F1', 'F1'], ['F2', 'F2'], ['F3', 'F3'], ['F4', 'F4'],
  ['F5', 'F5'], ['F6', 'F6'], ['F7', 'F7'], ['F8', 'F8'], ['F9', 'F9'], ['F10', 'F10'],
  ['Ins', 'Insert'], ['Del', 'Delete'], ['Home', 'Home'], ['End', 'End'],
  ['PgUp', 'PageUp'], ['PgDn', 'PageDown'], ['Caps', '__CAPS__'], ['Break', '__BREAK__']
];

let shiftActive = false, capsActive = false, ctrlActive = false, altActive = false;
let lastShiftTap = 0;
let lastVisualState = '';
const charBtns = [];
const modBtns = {};

function clearMods() {
  if (!shiftActive && !ctrlActive && !altActive) return;
  shiftActive = false;
  ctrlActive = false;
  altActive = false;
  updateOskVisuals();
}

function updateOskVisuals() {
  const upper = shiftActive || capsActive;
  const shiftDigits = shiftActive && !ctrlActive && !altActive;
  const stateKey = `${upper ? 1 : 0}${shiftDigits ? 1 : 0}`;

  if (stateKey !== lastVisualState) {
    lastVisualState = stateKey;
    for (const { btn, base, isDigit } of charBtns) {
      btn.textContent = isDigit
        ? (shiftDigits ? DIGIT_SHIFT[base] : base)
        : (upper ? base.toUpperCase() : base);
    }
  }
  if (modBtns.shift) {
    modBtns.shift.textContent = capsActive ? '⇪' : '⇧';
    modBtns.shift.classList.toggle('active', shiftActive && !capsActive);
    modBtns.shift.classList.toggle('caps', capsActive);
    modBtns.shift.setAttribute('aria-pressed', String(shiftActive || capsActive));
  }
  if (modBtns.caps) {
    modBtns.caps.classList.toggle('caps', capsActive);
    modBtns.caps.setAttribute('aria-pressed', String(capsActive));
  }
  if (modBtns.ctrl) {
    modBtns.ctrl.classList.toggle('active', ctrlActive);
    modBtns.ctrl.setAttribute('aria-pressed', String(ctrlActive));
  }
  if (modBtns.alt) {
    modBtns.alt.classList.toggle('active', altActive);
    modBtns.alt.setAttribute('aria-pressed', String(altActive));
  }
}

function pressCharKey(base) {
  let ch = base;
  const hasCtrlOrAlt = ctrlActive || altActive;
  if (/^[a-z]$/.test(base) && !hasCtrlOrAlt && (shiftActive || capsActive)) {
    ch = base.toUpperCase();
  } else if (DIGIT_SHIFT[base] && shiftActive && !hasCtrlOrAlt) {
    ch = DIGIT_SHIFT[base];
  }
  const mapped = charToKey(ch);
  if (mapped) {
    const useShift = mapped.shift || (shiftActive && hasCtrlOrAlt);
    queueKey(mapped.info, ctrlActive, altActive, useShift, 14);
  }
  clearMods();
}

function pressSpecialKey(name) {
  if (name === '__CAPS__') {
    capsActive = !capsActive;
    shiftActive = false;
    updateOskVisuals();
    return;
  }
  if (name === '__BREAK__') {
    queueKey(KEY_INFO.Pause, true, altActive, shiftActive, 40);
    clearMods();
    return;
  }
  queueKey(KEY_INFO[name], ctrlActive, altActive, shiftActive, 16);
  clearMods();
}

function makeKey(label, cls, onTap, opts = {}) {
  const { repeatable = false, inStrip = false } = opts;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `osk-key ${cls}`.trim();
  b.textContent = label;
  b.onmousedown = e => e.preventDefault();
  b.onclick = e => e.preventDefault();

  const press = () => b.classList.add('pressed');
  const release = () => b.classList.remove('pressed');

  if (inStrip) {
    // Scrollable strips: allow horizontal swipes, fire on clean tap release
    let startX = 0, startY = 0, moved = false, activeId = null;
    b.addEventListener('pointerdown', e => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      activeId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      moved = false;
      press();
    });
    b.addEventListener('pointermove', e => {
      if (e.pointerId !== activeId) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
        moved = true;
        release();
      }
    });
    b.addEventListener('pointerup', e => {
      if (e.pointerId !== activeId) return;
      release();
      if (!moved) onTap();
      activeId = null;
    });
    ['pointercancel', 'pointerleave'].forEach(ev => {
      b.addEventListener(ev, () => {
        moved = true;
        activeId = null;
        release();
      });
    });
    return b;
  }

  if (repeatable) {
    let delayId = null, repId = null;
    const stop = () => {
      clearTimeout(delayId);
      clearInterval(repId);
      delayId = repId = null;
      release();
    };
    b.addEventListener('pointerdown', e => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      stop();
      press();
      onTap();
      delayId = setTimeout(() => { repId = setInterval(onTap, 50); }, 320);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => b.addEventListener(ev, stop));
    return b;
  }

  // Instant touch-down trigger for main keyboard (handles overlapping two-thumb taps)
  b.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    press();
    onTap();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => b.addEventListener(ev, release));
  return b;
}

function buildOsk() {
  if (!osk) return;
  const bar = document.createElement('div');
  bar.className = 'osk-bar';
  const tabs = document.createElement('div');
  tabs.className = 'osk-tabs';
  const symTab = document.createElement('button');
  symTab.type = 'button'; symTab.className = 'osk-tab'; symTab.textContent = 'Symbols';
  symTab.setAttribute('aria-pressed', 'true');
  const fnTab = document.createElement('button');
  fnTab.type = 'button'; fnTab.className = 'osk-tab'; fnTab.textContent = 'Fn / Nav';
  fnTab.setAttribute('aria-pressed', 'false');
  tabs.append(symTab, fnTab);

  const actions = document.createElement('div');
  actions.className = 'osk-actions';
  if (kbInput) {
    const phoneBtn = document.createElement('button');
    phoneBtn.type = 'button'; phoneBtn.className = 'osk-phone'; phoneBtn.textContent = 'Phone KB';
    phoneBtn.onmousedown = e => e.preventDefault();
    phoneBtn.onclick = openPhoneKb;
    actions.append(phoneBtn);
  }
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button'; closeBtn.textContent = '×'; closeBtn.setAttribute('aria-label', 'Close keyboard');
  closeBtn.onclick = () => setOskOpen(false);
  actions.append(closeBtn);
  bar.append(tabs, actions);

  const symStrip = document.createElement('div');
  symStrip.className = 'osk-strip';
  for (const sym of CODING_SYMBOLS) {
    symStrip.append(makeKey(sym, '', () => pressCharKey(sym), { inStrip: true }));
  }

  const fnStrip = document.createElement('div');
  fnStrip.className = 'osk-strip';
  fnStrip.hidden = true;
  for (const [label, keyName] of FN_NAV_KEYS) {
    const cls = keyName === '__BREAK__' ? 'nav danger' : 'nav';
    const b = makeKey(label, cls, () => pressSpecialKey(keyName), { inStrip: true });
    if (keyName === '__CAPS__') modBtns.caps = b;
    fnStrip.append(b);
  }

  symTab.onclick = () => {
    symStrip.hidden = false; fnStrip.hidden = true;
    symTab.setAttribute('aria-pressed', 'true');
    fnTab.setAttribute('aria-pressed', 'false');
  };
  fnTab.onclick = () => {
    symStrip.hidden = true; fnStrip.hidden = false;
    symTab.setAttribute('aria-pressed', 'false');
    fnTab.setAttribute('aria-pressed', 'true');
  };

  const addCharRow = (chars, prefix = [], suffix = []) => {
    const row = document.createElement('div');
    row.className = 'osk-row';
    prefix.forEach(el => row.append(el));
    for (const ch of chars) {
      const b = makeKey(ch, '', () => pressCharKey(ch));
      charBtns.push({ btn: b, base: ch, isDigit: /^[0-9]$/.test(ch) });
      row.append(b);
    }
    suffix.forEach(el => row.append(el));
    return row;
  };

  const tabKey = makeKey('Tab', 'mod f-tab', () => pressSpecialKey('Tab'));
  const shiftKey = makeKey('⇧', 'mod f-shift', () => {
    const now = Date.now();
    if (capsActive) { capsActive = false; shiftActive = false; }
    else if (shiftActive && now - lastShiftTap < 400) { capsActive = true; shiftActive = false; }
    else { shiftActive = !shiftActive; }
    lastShiftTap = now;
    updateOskVisuals();
  });
  modBtns.shift = shiftKey;

  const bkspKey = makeKey('⌫', 'mod f-bksp', () => pressSpecialKey('Backspace'), { repeatable: true });
  const ctrlKey = makeKey('Ctrl', 'mod f-ctrl', () => { ctrlActive = !ctrlActive; updateOskVisuals(); });
  const altKey = makeKey('Alt', 'mod f-alt', () => { altActive = !altActive; updateOskVisuals(); });
  modBtns.ctrl = ctrlKey;
  modBtns.alt = altKey;

  const row5 = document.createElement('div');
  row5.className = 'osk-row';
  row5.append(
    ctrlKey,
    altKey,
    makeKey('Space', 'f-space', () => pressCharKey(' ')),
    makeKey('←', 'nav f-arrow', () => pressSpecialKey('ArrowLeft'), { repeatable: true }),
    makeKey('↑', 'nav f-arrow', () => pressSpecialKey('ArrowUp'), { repeatable: true }),
    makeKey('↓', 'nav f-arrow', () => pressSpecialKey('ArrowDown'), { repeatable: true }),
    makeKey('→', 'nav f-arrow', () => pressSpecialKey('ArrowRight'), { repeatable: true }),
    makeKey('↵', 'enter f-enter', () => pressSpecialKey('Enter'))
  );

  osk.append(
    bar,
    symStrip,
    fnStrip,
    addCharRow('1234567890'),
    addCharRow('qwertyuiop'),
    addCharRow('asdfghjkl', [tabKey]),
    addCharRow('zxcvbnm', [shiftKey], [bkspKey]),
    row5
  );
  updateOskVisuals();
}

function setOskOpen(open) {
  if (!osk || !oskBtn) return;
  osk.hidden = !open;
  document.body.classList.toggle('osk-open', open);
  oskBtn.setAttribute('aria-pressed', String(open));
  if (open && kbInput && document.activeElement === kbInput) kbInput.blur();
  if (!open) { capsActive = false; clearMods(); }
  nudgeResize();
}

if (osk && oskBtn) {
  buildOsk();
  oskBtn.onclick = () => setOskOpen(osk.hidden);
}

/* 7. Buttons & controls */
const busyButtons = document.querySelectorAll('#restart, #import, #export');
async function run(task) {
  busyButtons.forEach(b => { b.disabled = true; });
  try { await task(); }
  catch (e) { console.error(e); say(`Failed: ${e.message}`); }
  finally { busyButtons.forEach(b => { b.disabled = false; }); }
}
$('import').onclick = () => $('sourceFiles').click();
$('restart').onclick = () => confirm('Unsaved editor text will be lost. Restart?')
  && run(async () => { await save(); await boot(); });
$('export').onclick = () => run(exportFiles);
$('sourceFiles').onchange = e => {
  const list = [...e.target.files];
  e.target.value = '';
  if (running && !confirm('Importing restarts Turbo C++. Saved your work with F2?')) return;
  run(() => importFiles(list));
};

/* Mobile keys strip */
const mobileKeys = $('mobile-keys');
const keysBtn = $('toggle-keys');
function setKeysOpen(open) {
  mobileKeys.hidden = !open;
  keysBtn.setAttribute('aria-pressed', String(open));
  nudgeResize();
}
if (matchMedia('(max-width: 768px), (pointer: coarse)').matches) setKeysOpen(true);
keysBtn.onclick = () => setKeysOpen(mobileKeys.hidden);

/* Fit vs Stretch toggle */
if (stretchBtn) {
  stretchBtn.onclick = () => {
    stretchMode = !stretchMode;
    stretchBtn.setAttribute('aria-pressed', String(stretchMode));
    stretchBtn.textContent = stretchMode ? 'Fit 4:3' : 'Stretch';
    fitCanvas();
  };
}

/* Bind shortcut & mobile key buttons without stealing canvas focus */
document.querySelectorAll('[data-key]').forEach(btn => {
  btn.onmousedown = e => e.preventDefault();
  btn.onclick = () => sendKey(
    btn.dataset.key,
    btn.dataset.ctrl === 'true',
    btn.dataset.alt === 'true'
  );
});

/* Fullscreen toggles (app fullscreen + DOS-only fullscreen) */
const fsBtn = $('fullscreen');
const dosFsBtn = $('dos-fullscreen');
const exitDosBtn = $('exit-dos-full');

function setDosOnly(on) {
  document.body.classList.toggle('dos-only', on);
  exitDosBtn.hidden = !on;
  if (on && osk && !osk.hidden) setOskOpen(false);
  nudgeResize();
}

fsBtn.onclick = async () => {
  try {
    setDosOnly(false);
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch (e) {
    say(`Fullscreen unavailable: ${e.message}`);
  }
};

dosFsBtn.onclick = async () => {
  try {
    setDosOnly(true);
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
  } catch (e) {
    say(`Fullscreen unavailable: ${e.message}`);
  }
};

exitDosBtn.onclick = async () => {
  setDosOnly(false);
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
};

addEventListener('fullscreenchange', () => {
  const isFull = Boolean(document.fullscreenElement);
  fsBtn.textContent = isFull ? 'Exit Full' : 'Fullscreen';
  if (!isFull) setDosOnly(false);
  nudgeResize();
});

/* Stop F-keys (like F5) and accidental tab closing from taking over */
addEventListener('keydown', e => { if (/^F([1-9]|10)$/.test(e.key)) e.preventDefault(); }, true);
addEventListener('beforeunload', e => { if (running) e.preventDefault(); });

/* Keep viewport and canvas synced across orientation & keyboard changes */
syncViewport();
addEventListener('resize', syncViewport);
addEventListener('orientationchange', nudgeResize);
if (screen.orientation?.addEventListener) {
  screen.orientation.addEventListener('change', nudgeResize);
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', nudgeResize);
}
if (window.ResizeObserver && dosEl) {
  new ResizeObserver(() => fitCanvas()).observe(dosEl);
}
if (window.MutationObserver && dosEl) {
  new MutationObserver(() => {
    if (dosEl.querySelector('canvas')) fitCanvas();
  }).observe(dosEl, { childList: true, subtree: true });
}

run(boot);
}