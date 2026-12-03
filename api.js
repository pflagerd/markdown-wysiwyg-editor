'use strict';
// api.js — markdown-wysiwyg-editor's file operations (adapted from
// pflagerd/text-editor's api.js). Each property of the object that
// makeApi() returns is an operation the page calls with
// chromeApp.call(op, args); errors are thrown and reach the page as rejected
// promises. Used the same way in window mode (chrome-app.js handlers) and in
// tab mode (the extension's native messaging host).

const fs   = require('fs');
const os   = require('os');
const path = require('path');

const MAX_BYTES = 32 * 1024 * 1024;    // refuse to open anything bigger

function abs(p) {
  if (typeof p !== 'string' || !p) throw new Error('No path given');
  if (p === '~' || p.startsWith('~/')) p = path.join(os.homedir(), p.slice(1));
  if (!path.isAbsolute(p)) throw new Error(`Not an absolute path: ${p}`);
  return path.normalize(p);
}

function mtimeOf(p) {
  const st = fs.statSync(p, { throwIfNoEntry: false });
  return st ? st.mtimeMs : null;
}

function writable(p) {
  try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; }
}

function makeApi() {
  return {
    // A file's text, or { missing: true } if it does not exist (a new file,
    // created on the first save). Refuses binary files; files that are not
    // valid UTF-8 open read-only, since saving them would change their bytes.
    async read({ path: p }) {
      p = abs(p);
      const st = fs.statSync(p, { throwIfNoEntry: false });
      if (!st) {
        const dir = path.dirname(p);
        return { missing: true, path: p, dirExists: !!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() };
      }
      if (st.isDirectory()) throw new Error(`${p} is a directory`);
      if (st.size > MAX_BYTES) throw new Error(`${p} is ${st.size} bytes; this editor opens files up to ${MAX_BYTES}`);
      let buf = fs.readFileSync(p);
      if (buf.subarray(0, 8192).includes(0)) throw new Error(`${p} looks like a binary file (it contains NUL bytes)`);
      let bom = false;
      if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) { bom = true; buf = buf.subarray(3); }
      let text, utf8 = true;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch { text = buf.toString('latin1'); utf8 = false; }
      return {
        path: p, text, bom, utf8,
        mtimeMs: st.mtimeMs,
        readOnly: !utf8 || !writable(p),
      };
    },

    // Save text to path. expectMtimeMs: the file's mtime when it was read or
    // last saved; if the file has changed since, refuse (code CHANGED) unless
    // force. If the file exists and expectMtimeMs is null (Save As onto an
    // existing file), refuse (code EXISTS) unless force. The codes start the
  // error message ("CHANGED: …", "EXISTS: …"), since only the message
  // reaches the page. Writes in place, so
    // the file keeps its permissions, owner and hard links.
    async write({ path: p, text, bom = false, expectMtimeMs = null, force = false }) {
      p = abs(p);
      if (typeof text !== 'string') throw new Error('No text given');
      const now = mtimeOf(p);
      if (!force && now !== null) {
        if (expectMtimeMs === null) throw new Error(`EXISTS: ${p} already exists`);
        if (now !== expectMtimeMs) throw new Error(`CHANGED: ${p} has changed on disk since it was opened`);
      }
      if (!force && now === null && expectMtimeMs !== null) {
        throw new Error(`CHANGED: ${p} has been deleted or moved since it was opened`);
      }
      const body = bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]) : Buffer.from(text, 'utf8');
      fs.writeFileSync(p, body);
      return { path: p, mtimeMs: mtimeOf(p) };
    },

    async stat({ path: p }) {
      p = abs(p);
      const st = fs.statSync(p, { throwIfNoEntry: false });
      if (!st) return { exists: false };
      return { exists: true, isDir: st.isDirectory(), mtimeMs: st.mtimeMs, size: st.size };
    },

    // A directory's entries for the open/save dialog: folders first, then
    // files, each sorted by name the way a person would (1, 2, 10).
    async list({ dir, hidden = false }) {
      dir = abs(dir);
      const entries = [];
      for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!hidden && d.name.startsWith('.')) continue;
        let isDir = d.isDirectory();
        if (d.isSymbolicLink()) isDir = !!fs.statSync(path.join(dir, d.name), { throwIfNoEntry: false })?.isDirectory();
        entries.push({ name: d.name, isDir });
      }
      const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      entries.sort((a, b) => (b.isDir - a.isDir) || coll.compare(a.name, b.name));
      return { dir, parent: path.dirname(dir) === dir ? null : path.dirname(dir), entries, home: os.homedir() };
    },

    async mkdir({ path: p }) {
      p = abs(p);
      fs.mkdirSync(p);          // not recursive: one new folder, and an error if it exists
      return { path: p };
    },

  };
}

module.exports = { makeApi };
