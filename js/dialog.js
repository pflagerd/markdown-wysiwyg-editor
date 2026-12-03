// dialog.js — the Open / Save As dialog used when launch runs the editor
// (window.chromeApp is there): a folder listing from node (api.js "list"),
// a folder path you can type, and a file name. Modelled on
// pflagerd/text-editor's file dialog. Browsers' own file pickers are not
// used there because they give the page no path (so node could not save to
// it), and Chrome does not show them in a cross-origin frame such as a
// pflagerd/workbench panel.

const FileDialog = (() => {
  'use strict';

  const norm = (p) => {
    const out = [];
    for (const s of p.split('/')) {
      if (!s || s === '.') continue;
      if (s === '..') out.pop(); else out.push(s);
    }
    return '/' + out.join('/');
  };
  const join = (dir, name) => (name.startsWith('/') ? name : dir.replace(/\/+$/, '') + '/' + name);
  const dirname = (p) => norm(p + '/..');
  const basename = (p) => p.replace(/\/+$/, '').split('/').pop();

  // Resolves with an absolute path, or null if cancelled.
  // mode: 'open' (an existing file) or 'save' (a name, maybe new).
  function show({ mode, dir, name = '' }) {
    const dlg = document.createElement('dialog');
    dlg.className = 'file-dialog';
    dlg.innerHTML = `
      <form method="dialog">
        <h2></h2>
        <div class="fd-bar">
          <button type="button" class="fd-up" title="Parent folder (Alt+Up)">↑</button>
          <button type="button" class="fd-home" title="Home folder">⌂</button>
          <input class="fd-dir" spellcheck="false" title="Folder (type a path and press Enter)">
          <label title="Show files and folders whose names start with a dot"><input type="checkbox" class="fd-hidden"> Hidden</label>
        </div>
        <ul class="fd-list" tabindex="0"></ul>
        <div class="fd-name"><span></span><input class="fd-file" spellcheck="false"></div>
        <div class="fd-error" role="alert"></div>
        <div class="fd-buttons">
          <button type="button" class="fd-cancel">Cancel</button>
          <button type="submit" class="fd-ok primary"></button>
        </div>
      </form>`;
    const q = (s) => dlg.querySelector(s);
    q('h2').textContent = mode === 'save' ? 'Save As' : 'Open';
    q('.fd-name span').textContent = mode === 'save' ? 'Save as:' : 'File:';
    q('.fd-ok').textContent = mode === 'save' ? 'Save' : 'Open';
    const list = q('.fd-list'), dirInput = q('.fd-dir'), nameInput = q('.fd-file'), err = q('.fd-error');
    let cur = null, home = null, entries = [], sel = -1, replaceOk = null;
    nameInput.value = name;
    nameInput.addEventListener('input', () => { replaceOk = null; err.textContent = ''; });

    async function go(d) {
      try {
        const r = await chromeApp.call('list', { dir: d, hidden: q('.fd-hidden').checked });
        cur = r.dir; home = r.home; entries = r.entries; sel = -1; replaceOk = null;
        dirInput.value = cur;
        err.textContent = '';
        render();
        list.scrollTop = 0;
      } catch (e) { err.textContent = e.message; dirInput.value = cur || d; }
    }
    function render() {
      list.textContent = '';
      if (!entries.length) {
        const li = document.createElement('li'); li.className = 'empty'; li.textContent = '(empty folder)'; list.appendChild(li);
      }
      entries.forEach((e, i) => {
        const li = document.createElement('li');
        li.className = (e.isDir ? 'dir' : 'file') + (i === sel ? ' sel' : '');
        li.textContent = e.name;
        li.onclick = () => select(i);
        li.ondblclick = () => activate(i);
        list.appendChild(li);
      });
    }
    function select(i) {
      sel = i;
      const e = entries[i];
      if (e && !e.isDir) { nameInput.value = e.name; replaceOk = null; err.textContent = ''; }
      [...list.children].forEach((li, j) => li.classList.toggle('sel', j === i));
      if (list.children[i]) list.children[i].scrollIntoView({ block: 'nearest' });
    }
    function activate(i) {
      const e = entries[i];
      if (!e) return;
      if (e.isDir) go(join(cur, e.name));
      else { nameInput.value = e.name; q('form').requestSubmit(); }
    }

    // What OK means. A name with a / in it is a path (relative to the folder
    // shown); a folder's name goes into that folder. Saving over an existing
    // file needs a second click.
    async function check() {
      const n = nameInput.value.trim();
      if (!n) { err.textContent = 'Type a file name.'; return null; }
      const p = norm(join(cur, n));
      let st;
      try { st = await chromeApp.call('stat', { path: p }); } catch (e) { err.textContent = e.message; return null; }
      if (st.exists && st.isDir) { nameInput.value = ''; await go(p); return null; }
      if (mode === 'open' && !st.exists) { err.textContent = `${p} does not exist.`; return null; }
      if (mode === 'save' && st.exists && replaceOk !== p) {
        replaceOk = p;
        err.textContent = `${basename(p)} already exists. Click Save again to replace it.`;
        return null;
      }
      return p;
    }

    return new Promise((resolve) => {
      const finish = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      q('.fd-up').onclick = () => go(dirname(cur));
      q('.fd-home').onclick = () => go(home);
      q('.fd-hidden').onchange = () => go(cur);
      q('.fd-cancel').onclick = () => finish(null);
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });   // Esc
      dirInput.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); go(norm(dirInput.value.trim() || '/')); }
      };
      list.onkeydown = (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); select(Math.min(sel + 1, entries.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); select(Math.max(sel - 1, 0)); }
        else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); activate(sel); }
        else if (e.key === 'Backspace') { e.preventDefault(); go(dirname(cur)); }
      };
      dlg.addEventListener('keydown', (e) => {
        if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); go(dirname(cur)); }
      });
      q('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const p = await check();
        if (p) finish(p);
      });
      document.body.appendChild(dlg);
      dlg.showModal();
      go(dir).then(() => {
        if (mode === 'save') {
          nameInput.focus();
          const dot = nameInput.value.lastIndexOf('.');
          nameInput.setSelectionRange(0, dot > 0 ? dot : nameInput.value.length);
        } else list.focus();
      });
    });
  }

  return { show, dirname, basename };
})();

if (typeof window !== 'undefined') window.FileDialog = FileDialog;
