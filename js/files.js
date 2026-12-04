// files.js — opening and saving .md files.
//
// Run by launch (window.chromeApp is there, in a Chrome app window or a tab
// of the extension): node reads and writes files by their real paths
// (api.js), and Open / Save As use FileDialog (dialog.js). A save refuses to
// overwrite a file that changed on disk since it was opened, unless you say
// so.
//
// Without launch (index.html opened some other way): the File System Access
// API where the browser has it, else <input type=file> to open and a
// download to save, as before.
//
// Either way, IndexedDB keeps unsaved work per file, so an accidental reload
// or crash doesn't lose it.

const Files = (() => {
  'use strict';

  const native = typeof window !== 'undefined' && !!window.chromeApp;
  const supportsFSA = typeof window !== 'undefined' &&
    'showOpenFilePicker' in window && 'showSaveFilePicker' in window;

  const PICKER_OPTS = {
    types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown', '.mdown', '.mkd', '.txt'] } }],
  };

  let handle = null;      // current FileSystemFileHandle (FSA path only)
  let name = null;        // current file name for display / download
  // native only
  let filePath = null;    // absolute path of the current file, or null (untitled)
  let mtimeMs = null;     // its mtime when read or last saved (null: not on disk yet)
  let bom = false;        // it started with a UTF-8 byte order mark
  let dir = null;         // where Open / Save As start
  let readOnly = false;   // not writable, or not UTF-8 (saving would change its bytes): Save means Save As

  const basename = (p) => p.split('/').pop();
  const dirOf = (p) => p.replace(/\/[^/]*$/, '') || '/';

  // ---- start (native) ------------------------------------------------------
  // What launch was asked to open: { file } or { dir }, maybe with view.
  async function start() {
    const t = await chromeApp.call('start', { query: location.search });
    dir = t.dir || dirOf(t.file);
    return t;
  }

  // Read a file by path. A file that does not exist yet opens empty and is
  // created by the first save. Returns { name, path, text, missing, readOnly }.
  async function openPath(p) {
    const r = await chromeApp.call('read', { path: p });
    filePath = r.path; name = basename(r.path); dir = dirOf(r.path);
    if (r.missing) {
      if (!r.dirExists) throw new Error(`The folder ${dir} does not exist`);
      mtimeMs = null; bom = false; readOnly = false;
      return { name, path: filePath, text: '', missing: true, readOnly: false };
    }
    mtimeMs = r.mtimeMs; bom = !!r.bom; readOnly = !!r.readOnly;
    return { name, path: filePath, text: r.text, missing: false, readOnly: !!r.readOnly };
  }

  // ---- open ---------------------------------------------------------------
  async function open() {
    if (native) {
      const p = await FileDialog.show({ mode: 'open', dir: dir || '/' });
      if (!p) throw new DOMException('Cancelled', 'AbortError');
      return openPath(p);
    }
    if (supportsFSA) {
      const [h] = await window.showOpenFilePicker(PICKER_OPTS);
      const file = await h.getFile();
      handle = h; name = file.name;
      return { name, text: await file.text() };
    }
    return openViaInput();
  }

  function openViaInput() {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain';
      input.onchange = () => {
        const file = input.files && input.files[0];
        if (!file) return reject(new DOMException('No file', 'AbortError'));
        handle = null; name = file.name;
        const reader = new FileReader();
        reader.onload = () => resolve({ name, text: String(reader.result) });
        reader.onerror = () => reject(reader.error);
        reader.readAsText(file);
      };
      // user-gesture required; called from a click handler
      input.click();
    });
  }

  // ---- save ---------------------------------------------------------------
  // Returns true if written to disk, false if it fell back to download.
  async function save(text) {
    if (native) {
      if (!filePath || readOnly) return saveAs(text);
      await writeNative(filePath, text, mtimeMs);
      return true;
    }
    if (supportsFSA && handle) {
      await writeHandle(handle, text);
      return true;
    }
    return saveAs(text);
  }

  async function saveAs(text) {
    if (native) {
      const p = await FileDialog.show({ mode: 'save', dir: dir || '/', name: name || 'untitled.md' });
      if (!p) throw new DOMException('Cancelled', 'AbortError');
      // The dialog has already asked before replacing an existing file
      await writeNative(p, text, null, true);
      return true;
    }
    if (supportsFSA) {
      try {
        const h = await window.showSaveFilePicker({
          ...PICKER_OPTS,
          suggestedName: name || 'untitled.md',
        });
        await writeHandle(h, text);
        handle = h; name = h.name;
        return true;
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        // fall through to download on unexpected failures
      }
    }
    download(text, name || 'untitled.md');
    return false;
  }

  // Write through node. If the file changed on disk since it was read, ask
  // before overwriting it.
  async function writeNative(p, text, expectMtimeMs, force = false) {
    let r;
    try {
      r = await chromeApp.call('write', { path: p, text, bom, expectMtimeMs, force });
    } catch (e) {
      if (!/^(CHANGED|EXISTS):/.test(e.message)) throw e;
      if (!confirm(e.message.replace(/^\w+: /, '') + '.\n\nOverwrite it with this document?')) {
        throw new DOMException('Cancelled', 'AbortError');
      }
      r = await chromeApp.call('write', { path: p, text, bom, expectMtimeMs, force: true });
    }
    if (!filePath) forget(keyOf(null));   // the untitled work is in a file now
    readOnly = false;
    filePath = r.path; mtimeMs = r.mtimeMs; name = basename(r.path); dir = dirOf(r.path);
  }

  async function writeHandle(h, text) {
    const w = await h.createWritable();
    await w.write(text);
    await w.close();
  }

  function download(text, filename) {
    const blob = new Blob([text], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function currentName() { return name; }
  function currentPath() { return filePath; }
  function currentDir() { return dir; }
  function hasHandle() { return !!handle; }
  function reset() { handle = null; name = null; filePath = null; mtimeMs = null; bom = false; readOnly = false; }

  // ---- IndexedDB autosave -------------------------------------------------
  // One entry per file path ('untitled' for a document with none), so that
  // tabs with different files do not restore each other's work.
  const DB = 'mdedit', STORE = 'session';
  const keyOf = (p) => (p ? 'file:' + p : 'untitled');
  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function autosave(state) {
    try {
      const db = await idb();
      await new Promise((res, rej) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(state, native ? keyOf(filePath) : 'last');
        tx.oncomplete = res; tx.onerror = () => rej(tx.error);
      });
      db.close();
    } catch (_) { /* best-effort */ }
  }
  async function forget(key) {
    try {
      const db = await idb();
      await new Promise((res, rej) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(key);
        tx.oncomplete = res; tx.onerror = () => rej(tx.error);
      });
      db.close();
    } catch (_) { /* best-effort */ }
  }
  async function loadAutosave() {
    try {
      const db = await idb();
      const val = await new Promise((res, rej) => {
        const tx = db.transaction(STORE, 'readonly');
        const r = tx.objectStore(STORE).get(native ? keyOf(filePath) : 'last');
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      db.close();
      return val || null;
    } catch (_) { return null; }
  }

  return {
    native, supportsFSA, start, openPath, open, save, saveAs, download,
    currentName, currentPath, currentDir, hasHandle, reset, autosave, loadAutosave,
  };
})();

if (typeof window !== 'undefined') window.Files = Files;
