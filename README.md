# Markdown WYSIWYG Editor

A WYSIWYG markdown editor built with **plain HTML / CSS / JavaScript / SVG** (no
framework, no build step) with **KaTeX** math support. It runs in Chrome, started and
served by a small node launcher, `launch`: no HTTP server, no TCP port, no npm
dependencies at run time. node reads and saves your files by their real paths.

It follows the same pattern as [pflagerd/dolphin-lite-web](https://github.com/pflagerd/dolphin-lite-web),
[pflagerd/text-editor](https://github.com/pflagerd/text-editor) and
[pflagerd/python-editor](https://github.com/pflagerd/python-editor): a `web+mdedit:` link opens a
file as a tab in your everyday Chrome (through an unpacked extension and a native messaging host),
`?window` gives a separate window, and the same links work from the desktop.

## Features

- **Hybrid live preview**: content renders inline (Obsidian/Typora style). Click
  a block to reveal its raw markdown, click away to re-render. The markdown string
  is always the source of truth, so undo/redo and round-tripping are exact.
- **Math**: inline `$…$` and block `$$…$$`, rendered with a locally vendored KaTeX
  (no CDN).
- **Markdown**: CommonMark basics plus GFM tables, task lists, strikethrough,
  autolinks, footnotes, definition-style references, and YAML/TOML front matter.
- **Code highlighting**: lightweight built-in highlighter (js/ts, python, html,
  css, json, bash, sql, markdown).
- **Files**: node reads and writes the file in place. A save refuses to overwrite a
  file that changed on disk since you opened it unless you say so. Open and Save As
  use the editor's own folder dialog. Unsaved work is kept per file in the page's
  IndexedDB, so a reload or crash doesn't lose it.
- **Folder tree** beside the editor, like Dolphin's Folders panel or WebStorm's Project view: it
  shows the open file's folder and follows the file to other folders. Folders open in place; a
  click on a file opens it (in tab mode as another tab, in a window in place of the current
  document); double-click a folder or use **Set as Root** to re-root it; Up goes to the parent; the
  eye shows hidden files. The toolbar's first button or `Ctrl+Alt+P` shows or hides it.
  `js/filetree.js` and `css/filetree.css` are shared with
  [pflagerd/text-editor](https://github.com/pflagerd/text-editor) (copied unchanged from its
  commit 1e4a488), so the tree works the same in both.
- **Toolbar + keyboard shortcuts**; a theme button (the half-filled circle at the right of the
  toolbar) that flips **Light ↔ Dark**, one click each way, as in text-editor. Until you first
  click it, the theme follows Chrome's light or dark mode. The choice is remembered and applied
  before the page is drawn (`js/theme.js`). To follow Chrome again, clear it in DevTools:
  `localStorage.removeItem('theme')`.

## Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+O` | Open file |
| `Ctrl+S` | Save (`Shift` = Save As) |
| `Ctrl+Alt+P` | Show / hide the folder tree |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |
| `Ctrl+B` / `I` / `K` / `E` | Bold / Italic / Link / Inline code |
| `Esc` | Commit the current block |
| `↑` / `↓` at a block edge | Move to the adjacent block |

## Running

Needs `node` at `/usr/bin/node` (Kubuntu: `sudo apt install nodejs`) and Chrome or
Chromium. Clone it next to the files you want to link to, for example into
`cracking-the-coding-interview/.markdown-wysiwyg-editor/`.

```bash
./launch notes.md          # edit notes.md in a Chrome app window (created on first save if new)
./launch --view notes.md   # open it in Preview
./launch                   # an untitled document; Save As starts in the current folder
./launch --help            # everything else
```

Windows are Chrome **app windows** (no tab strip or address bar), in which Chrome reserves
no keyboard shortcuts. One launch runs at a time: a second `./launch` (or link) opens another
window in the same Chrome and exits. Chrome is the first of `google-chrome`,
`google-chrome-stable`, `chromium`, `chromium-browser` on `PATH`, or `$CHROME_APP_BROWSER`.
It runs with its own profile in `~/.cache/markdown-wysiwyg-editor/chrome`, since Chrome 136+
refuses DevTools control of your default profile
([Chrome blog](https://developer.chrome.com/blog/remote-debugging-port)).

### Links: `web+mdedit:`

```html
<a target="_blank" href="web+mdedit:dpp/notes.md">notes</a>          <!-- relative -->
<a target="_blank" href="web+mdedit:///home/you/notes.md">notes</a>  <!-- absolute -->
<a target="_blank" href="web+mdedit:dpp/notes.md?view">notes</a>     <!-- in Preview -->
<a target="_blank" href="web+mdedit:dpp/notes.md?window">notes</a>   <!-- a separate window -->
<a target="_blank" href="web+mdedit:dpp/">new note in dpp/</a>       <!-- untitled, saves into dpp/ -->
```

Relative links are relative to the folder that contains this checkout (so with the clone at
`cracking-the-coding-interview/.markdown-wysiwyg-editor/`, relative to
`cracking-the-coding-interview/`). Custom schemes for `registerProtocolHandler` must be
`web+` followed by lowercase ASCII letters
([HTML spec](https://html.spec.whatwg.org/multipage/system-state.html#normalize-protocol-handler-parameters)).
Which app a Markdown link opens is chosen by its scheme: `web+mdedit:` is this editor; a viewer
uses a scheme of its own.

**As a tab in your everyday Chrome** (once):

```bash
./launch --install-extension
```

It copies the app into `extension/app/` and `extension/tab.html` and writes Chrome's native
messaging host file `~/.config/google-chrome/NativeMessagingHosts/pflagerd_markdown_wysiwyg_editor.json`
(also Chromium's, if you use Chromium) ([where Chrome looks](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#native-messaging-host-location)).
Then in Chrome: `chrome://extensions` → Developer mode → **Load unpacked** → this checkout's
`extension/` folder. Its ID is `hdbobgkjhoakdnpnopfcnneajpeapcga` (fixed by the `key` in
`extension/manifest.json`). On `http://localhost`, `127.0.0.1` and (if you allow file URLs in the
extension's details) `file://` pages, the extension catches `web+mdedit:` clicks itself. For other
pages, the setup page it opens on install registers it as Chrome's handler for `web+mdedit:`.
Each tab runs its own `launch` process (the native host) for its file work. After pulling a new
version, run `--install-extension` again and reload the extension. `--uninstall-extension` undoes
it.

Chrome accepts at most 1 MB in one message from a native host, so `launch` sends longer answers
(a big file) in pieces that the tab puts back together.

**From the desktop** (links clicked outside Chrome, `xdg-open`):

```bash
./launch --install-url-handler      # relative links: relative to the folder containing this checkout
./launch --uninstall-url-handler
```

This writes `~/.local/share/applications/markdown-wysiwyg-editor-url-handler.desktop`, a small
script in `~/.local/bin`, and the `x-scheme-handler/web+mdedit` default in
`~/.config/mimeapps.list` ([MIME apps spec](https://specifications.freedesktop.org/mime-apps-spec/latest/)).
If the extension is installed and Chrome is running, the link opens as a tab there; otherwise as
a window.

### In the workbench

A tab refuses to run inside another page's frame, except inside
[pflagerd/workbench](https://github.com/pflagerd/workbench) (extension ID
`eplpknohkbedmgnfakaoiekcoolfalmb`), whose panels hold apps. A panel's `src` is

```
chrome-extension://hdbobgkjhoakdnpnopfcnneajpeapcga/tab.html?link=web%2Bmdedit%3Adpp%2Fnotes.md
```

To allow another framing extension, add its origin to `FRAME_ANCESTORS` in
`extension/app-shim.js` and its ID to `extension_ids` in `extension/manifest.json`.

## Project layout

```
launch                  the launcher (#!/usr/bin/node): window mode, native messaging host,
                        --install-extension, --install-url-handler
api.js                  file operations the page calls (read, write, stat, list)
chrome-app.js           runs the page in Chrome over a DevTools pipe; from pflagerd/terminal
                        caf40ef (dolphin-lite-web d9742f1 plus its appWindows option)
cdp.js                  DevTools protocol over the pipe; unchanged from dolphin-lite-web d9742f1
native-messaging.js     Chrome native messaging, host side; unchanged from dolphin-lite-web d9742f1
extension/              the Chrome extension (background.js, content.js, app-shim.js, setup page)
index.html              app shell + toolbar (inline SVG icons)
css/app.css             theme + editor + rendered-markdown styles + file dialog
js/markdown.js          hand-written Markdown -> HTML engine
js/editor.js            hybrid live-preview editor core
js/highlight.js         lightweight syntax highlighter
js/math.js              KaTeX wrapper
js/dialog.js            Open / Save As dialog (folders listed by node)
js/filetree.js          folder tree for the side pane; unchanged from pflagerd/text-editor 1e4a488
css/filetree.css        its styles (likewise); css/app.css maps its colour names onto this app's
js/files.js             open/save through node; IndexedDB autosave
js/app.js               bootstrap, shortcuts, file ops, theme button
js/theme.js             applies a saved Light/Dark theme before the page is drawn
vendor/katex/           vendored KaTeX (JS + CSS + woff2 fonts)
icons/                  app icons (SVG + PNG)
tests/                  Playwright checks
```

Without `launch` (`index.html` opened some other way), the page still works with the browser's
File System Access pickers or upload/download, as it used to.

## Tests

```bash
npm install
npx playwright test                    # the page, served as launch serves it (tests/fixtures.js)
xvfb-run -a node tests/check-launch.js # launch's real window mode and the extension's tab mode
```

`check-launch.js` works in a temporary folder with its own Chrome profiles and native host file,
so it cannot touch your files or your Chrome. With a `pflagerd/workbench` checkout next to this
one, it also checks framing in a workbench panel. App windows need a display (hence `xvfb-run`);
in a cloud container, only Chrome (`CHROME_APP_BROWSER=/usr/bin/google-chrome`) opened them,
Playwright's Chromium build did not. `PW_CHROMIUM=/path/to/chromium` uses a Chromium of your own
instead of Playwright's download.

The markdown engine also runs in Node:

```bash
node -e "const M=require('./js/markdown.js'); console.log(M.render('# hi **there**'))"
```

## License

MIT, see [LICENSE](LICENSE).
