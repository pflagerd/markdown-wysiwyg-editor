// app.js — bootstrap: wire the markdown hooks, build the editor, toolbar,
// shortcuts, file open/save, theme and autosave.
//
// Run by launch (window.chromeApp is there), the editor opens the file or
// folder that launch was given (Files.start()); without launch it shows the
// welcome document or the last unsaved work.

(function () {
  'use strict';

  // Inject the math + highlight renderers into the markdown engine.
  Markdown.setHooks({
    math: (src, display) => MathRenderer.render(src, display),
    highlight: (code, lang) => Highlighter.highlight(code, lang),
  });

  const DEFAULT_DOC = [
    '---',
    'title: Welcome',
    'tags: [markdown, katex]',
    '---',
    '',
    '# Markdown WYSIWYG Editor',
    '',
    'Click any block to edit its **raw markdown**; click away to render it again.',
    'This is *hybrid live preview* — the text is always the source of truth.',
    '',
    '## Features',
    '',
    '- [x] GFM tables, task lists, ~~strikethrough~~, autolinks',
    '- [x] Inline math like $e^{i\\pi} + 1 = 0$ and display math below',
    '- [x] Footnotes[^note] and definition-style references',
    '- [ ] Your document goes here',
    '',
    '$$',
    '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}',
    '$$',
    '',
    '| Lang | Highlighted |',
    '|:-----|:-----------:|',
    '| js   | yes |',
    '| py   | yes |',
    '',
    '```js',
    'const greet = (name) => `Hello, ${name}!`;',
    'console.log(greet("world"));',
    '```',
    '',
    '> Open a local `.md` file with the folder icon, or press **Ctrl/Cmd+O**.',
    '',
    '[^note]: Footnotes render in their own section at the bottom.',
    '',
  ].join('\n');

  let editor;
  let savedText = '';         // last persisted/opened content, for dirty tracking
  let statusTimer = null;

  document.addEventListener('DOMContentLoaded', init);

  async function init() {
    const container = document.getElementById('editor');
    editor = Editor.create(container, {
      onChange: () => { markDirty(); queueAutosave(); },
    });

    let view = false;
    if (Files.native) {
      try {
        const t = await Files.start();
        view = !!t.view;
        if (t.file) await loadPath(t.file);
        else await loadUntitled();
      } catch (err) {
        editor.setDoc('', { resetHistory: true });
        savedText = editor.getDoc();
        setFileName(null);
        setStatus('Could not open: ' + err.message, 0);
      }
    } else await loadUntitled();
    markDirty();

    wireToolbar();
    wireShortcuts();
    wireTheme();
    wireViewTabs();
    wireSidePane();
    if (view) document.querySelector('[data-mode="preview"]').click();

    window.addEventListener('beforeunload', (e) => {
      if (editor.isDirtyAgainst(savedText)) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  // A file by path (launch only). Unsaved work kept for it is restored if
  // the file on disk is still what that work started from.
  async function loadPath(p) {
    const r = await Files.openPath(p);
    editor.setDoc(r.text, { resetHistory: true });
    savedText = editor.getDoc();
    setFileName(r.name, r.path);
    const auto = await Files.loadAutosave();
    if (auto && typeof auto.text === 'string' && auto.savedText === savedText && auto.text !== savedText) {
      editor.setDoc(auto.text, { resetHistory: true });
      setStatus('Restored unsaved changes to ' + r.name);
    } else if (r.missing) setStatus('New file: ' + r.path + ' (created when you save)');
    else if (r.readOnly) setStatus(r.name + ' is read-only here: Save As to keep changes', 0);
    else setStatus('Opened ' + r.path);
  }

  // The welcome document, or the untitled work kept from last time
  async function loadUntitled() {
    const auto = await Files.loadAutosave();
    if (auto && auto.text) {
      editor.setDoc(auto.text, { resetHistory: true });
      savedText = auto.savedText || '';
      if (auto.name && !Files.native) setFileName(auto.name);
      setStatus(auto.name ? `Restored unsaved work in ${auto.name}` : 'Restored unsaved work');
    } else {
      editor.setDoc(DEFAULT_DOC, { resetHistory: true });
      // Compare against the normalized doc (what getDoc returns), not the raw
      // DEFAULT_DOC, so a fresh load isn't flagged dirty.
      savedText = editor.getDoc();
      setFileName(null);
    }
  }

  // ---- toolbar ------------------------------------------------------------
  function wireToolbar() {
    document.querySelectorAll('[data-cmd]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        editor.command(btn.dataset.cmd);
      });
    });
    byId('btn-open').addEventListener('click', openFile);
    byId('btn-save').addEventListener('click', () => saveFile(false));
    byId('btn-saveas').addEventListener('click', () => saveFile(true));
    byId('btn-new').addEventListener('click', newFile);
  }

  // ---- view tabs (edit / preview / source) --------------------------------
  function wireViewTabs() {
    document.querySelectorAll('[data-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-mode]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        editor.setMode(btn.dataset.mode);
        document.getElementById('format-tools').style.visibility =
          btn.dataset.mode === 'edit' ? 'visible' : 'hidden';
      });
    });
  }

  // ---- keyboard shortcuts -------------------------------------------------
  function wireShortcuts() {
    document.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); saveFile(e.shiftKey); }
      else if (k === 'o') { e.preventDefault(); openFile(); }
      else if (k === 'z' && !e.shiftKey) { e.preventDefault(); editor.command('undo'); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); editor.command('redo'); }
    });
  }

  // ---- file operations ----------------------------------------------------
  async function openFile() {
    if (editor.isDirtyAgainst(savedText) &&
        !confirm('Discard unsaved changes and open another file?')) return;
    try {
      const { name, path, text } = await Files.open();
      editor.setDoc(text, { resetHistory: true });
      savedText = editor.getDoc();
      setFileName(name, path);
      markDirty();
      setStatus('Opened ' + (path || name));
      followInTree();
      queueAutosave();
    } catch (err) {
      if (err && err.name !== 'AbortError') setStatus('Open failed: ' + err.message);
    }
  }

  async function saveFile(forceAs) {
    try {
      const text = editor.getDoc();
      const wrote = forceAs ? await Files.saveAs(text) : await Files.save(text);
      savedText = text;
      setFileName(Files.currentName(), Files.currentPath());
      markDirty();
      setStatus(wrote ? 'Saved ' + (Files.currentPath() || Files.currentName() || '') : 'Downloaded ' + (Files.currentName() || 'file'));
      if (tree && Files.currentPath())
        tree.refresh(Files.currentDir()).then(() => followInTree()).catch(() => {});   // a new file shows up
      queueAutosave();
    } catch (err) {
      if (err && err.name !== 'AbortError') setStatus('Save failed: ' + err.message);
    }
  }

  function newFile() {
    if (editor.isDirtyAgainst(savedText) &&
        !confirm('Discard unsaved changes and start a new document?')) return;
    Files.reset();
    editor.setDoc('# Untitled\n\n', { resetHistory: true });
    savedText = editor.getDoc();
    setFileName(null);
    markDirty();
    setStatus('New document');
    queueAutosave();
  }

  // ---- folder tree (side pane) ------------------------------------------
  // js/filetree.js (copied unchanged from pflagerd/text-editor) shows the
  // folder of the open file, like Dolphin's Folders panel or WebStorm's
  // Project view; it follows the file when it moves to another folder.
  // Clicking a file opens it: in tab mode as another tab (one document per
  // tab), in a window here, as Open does. Only when run by launch, since
  // node lists the folders. Shown or hidden with the toolbar button or
  // Ctrl+Alt+P; the choice is remembered.
  let tree = null;
  let treeFollows = null;   // the folder the tree last followed
  function wireSidePane() {
    if (!Files.native)
      return;
    const btn = byId('btn-side');
    btn.hidden = false;
    let shown = true;
    try {
      shown = localStorage.getItem('sidePane') !== 'off';
    } catch (_) {}
    const set = (on) => {
      shown = on;
      byId('sidepane').hidden = !on;
      btn.classList.toggle('on', on);
      try {
        localStorage.setItem('sidePane', on ? 'on' : 'off');
      } catch (_) {}
      if (on)
        followInTree();
    };
    btn.addEventListener('click', () => set(!shown));
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        set(!shown);
      }
    });
    set(shown);
  }

  function followInTree() {
    if (byId('sidepane').hidden)
      return;
    if (!tree) {
      tree = new FileTree(byId('sidepane'), {
        list: (dir) => chromeApp.call('list', { dir, hidden: true }),
        open: (p) => openFromTree(p),
      });
    }
    const dir = Files.currentDir();
    if (!dir)
      return;
    if (dir !== treeFollows) {
      treeFollows = dir;
      tree.setRoot(dir).then(() => tree.reveal(Files.currentPath())).catch(() => {});
    } else {
      tree.reveal(Files.currentPath());
    }
  }

  async function openFromTree(p) {
    if (p === Files.currentPath())
      return;
    if (chromeApp.mode === 'tab') {
      chromeApp.openLink('web+mdedit://' + p.split('/').map(encodeURIComponent).join('/'));
      return;
    }
    if (editor.isDirtyAgainst(savedText) && !confirm('Discard unsaved changes and open another file?'))
      return;
    try {
      await loadPath(p);
      markDirty();
      queueAutosave();
      followInTree();
    } catch (err) {
      setStatus('Open failed: ' + err.message);
    }
  }

  // ---- autosave -----------------------------------------------------------
  let autosaveTimer = null;
  function queueAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      Files.autosave({
        text: editor.getDoc(),
        savedText,
        name: Files.currentName(),
      });
    }, 800);
  }

  // ---- theme --------------------------------------------------------------
  // Until you click the toolbar's theme button, the theme follows Chrome's
  // light or dark mode (prefers-color-scheme, which css/app.css uses when
  // <html> has no data-theme). The button flips Light ↔ Dark: each click
  // shows the opposite of what is on screen, and the choice is saved
  // (js/theme.js applies it early, before the page is drawn). Same as
  // pflagerd/text-editor's button.
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const shownTheme = () => document.documentElement.getAttribute('data-theme') || (darkQuery.matches ? 'dark' : 'light');
  function themeTip() {
    const shown = shownTheme();
    const other = shown === 'dark' ? 'Light' : 'Dark';
    const auto = document.documentElement.hasAttribute('data-theme') ? '' : ' (follows Chrome)';
    byId('btn-theme').title = `Theme: ${shown === 'dark' ? 'Dark' : 'Light'}${auto}. Click for ${other}`;
  }
  function wireTheme() {
    themeTip();
    darkQuery.addEventListener('change', themeTip);
    byId('btn-theme').addEventListener('click', () => {
      const next = shownTheme() === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem('theme', next);
      } catch (_) {}
      themeTip();
    });
  }

  // ---- status / filename --------------------------------------------------
  function setFileName(name, path) {
    const el = byId('filename');
    el.textContent = path || name || 'untitled.md';
    document.title = (name || 'untitled.md') + ' — Markdown Editor';
  }
  function markDirty() {
    const dirty = editor.isDirtyAgainst(savedText);
    byId('dirty').style.visibility = dirty ? 'visible' : 'hidden';
  }
  // ms: how long to show it; 0 keeps it until the next message
  function setStatus(msg, ms = 4000) {
    const el = byId('status');
    el.textContent = msg;
    clearTimeout(statusTimer);
    if (ms) statusTimer = setTimeout(() => { el.textContent = ''; }, ms);
  }

  function byId(id) { return document.getElementById(id); }
})();
