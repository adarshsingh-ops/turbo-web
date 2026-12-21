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

/* 6. Shortcut & mobile key helpers */
const KEY_INFO = {
  F2:         { key: 'F2',         code: 'F2',          keyCode: 113 },
  F3:         { key: 'F3',         code: 'F3',          keyCode: 114 },
  F5:         { key: 'F5',         code: 'F5',          keyCode: 116 },
  F9:         { key: 'F9',         code: 'F9',          keyCode: 120 },
  F10:        { key: 'F10',        code: 'F10',         keyCode: 121 },
  Escape:     { key: 'Escape',     code: 'Escape',      keyCode: 27  },
  Enter:      { key: 'Enter',      code: 'Enter',       keyCode: 13  },
  Tab:        { key: 'Tab',        code: 'Tab',         keyCode: 9   },
  ArrowUp:    { key: 'ArrowUp',    code: 'ArrowUp',     keyCode: 38  },
  ArrowDown:  { key: 'ArrowDown',  code: 'ArrowDown',   keyCode: 40  },
  ArrowLeft:  { key: 'ArrowLeft',  code: 'ArrowLeft',   keyCode: 37  },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight',  keyCode: 39  },
  Control:    { key: 'Control',    code: 'ControlLeft', keyCode: 17  },
  Alt:        { key: 'Alt',        code: 'AltLeft',     keyCode: 18  }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dispatchKey = (target, type, info, ctrl, alt) => target.dispatchEvent(
  new KeyboardEvent(type, {
    key: info.key, code: info.code, keyCode: info.keyCode, which: info.keyCode,
    ctrlKey: ctrl, altKey: alt, bubbles: true, cancelable: true
  })
);
async function sendKey(keyName, ctrl = false, alt = false) {
  const info = KEY_INFO[keyName];
  if (!info || !running) return;
  const target = document.querySelector('#dos canvas') || $('dos');
  target.focus?.({ preventScroll: true });
  if (ctrl) dispatchKey(target, 'keydown', KEY_INFO.Control, true, alt);
  if (alt)  dispatchKey(target, 'keydown', KEY_INFO.Alt, ctrl, true);
  if (ctrl || alt) await sleep(30);
  dispatchKey(target, 'keydown', info, ctrl, alt);
  await sleep(60);
  dispatchKey(target, 'keyup', info, ctrl, alt);
  if (ctrl || alt) await sleep(25);
  if (alt)  dispatchKey(target, 'keyup', KEY_INFO.Alt, ctrl, false);
  if (ctrl) dispatchKey(target, 'keyup', KEY_INFO.Control, false, false);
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
}
if (matchMedia('(max-width: 768px), (pointer: coarse)').matches) setKeysOpen(true);
keysBtn.onclick = () => setKeysOpen(mobileKeys.hidden);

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
  setTimeout(() => dispatchEvent(new Event('resize')), 50);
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
});

/* Stop F-keys (like F5) and accidental tab closing from taking over */
addEventListener('keydown', e => { if (/^F([1-9]|10)$/.test(e.key)) e.preventDefault(); }, true);
addEventListener('beforeunload', e => { if (running) e.preventDefault(); });

run(boot);
} 