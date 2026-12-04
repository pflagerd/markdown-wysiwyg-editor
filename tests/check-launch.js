// Checks launch's two real modes end to end, in headless Chromium:
//
//   window mode: chrome-app.js starts Chrome over a DevTools pipe, with app
//     windows (appWindows), and serves the page itself (as ./launch FILE
//     does), with api.js doing the file work: the file in ?file= opens and
//     saves.
//   tab mode: the extension (extension/, with the app copied in by
//     launch --install-extension) is loaded into Chromium, with launch as
//     its native messaging host: web+mdedit: links on a local page open
//     the file as a tab of the extension (relative and absolute links,
//     ?view), it saves, a file over native messaging's 1 MB limit arrives
//     whole, a missing folder is reported, and the tab refuses to run in
//     another page's frame.
//
// Everything happens in a temporary folder: its own Chrome profiles, its own
// native messaging host file (in the profile, where Chromium looks when
// started with --user-data-dir), and HOME set there for the host, so the
// checks cannot touch your files or your Chrome. Prints PASS or FAIL lines;
// exits with status 1 if any failed.
//
//   xvfb-run -a node tests/check-launch.js
// (without a display, window mode runs headless and the app-window check
// fails: see windowMode)
// DEBUG=1 keeps the temporary folder and prints the native host's log.
// Needs the playwright package (npm install) and its Chromium, or set
// PW_CHROMIUM to a Chromium binary.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const HERE = path.join(__dirname, '..');
const { ChromeApp } = require(path.join(HERE, 'chrome-app.js'));
const { makeApi } = require(path.join(HERE, 'api.js'));
const { serve, startFor, ORIGIN } = require(path.join(HERE, 'launch'));
// Window mode's Chrome: $CHROME_APP_BROWSER, else Playwright's Chromium
const CHROMIUM = process.env.CHROME_APP_BROWSER || process.env.PW_CHROMIUM || chromium.executablePath();
const HOST_NAME = 'pflagerd_markdown_wysiwyg_editor';

let failed = 0;
function check(name, ok, extra) { if (!ok) failed++; console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + '  ' + (extra === undefined ? '' : String(extra))); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { try { if (await fn()) return true; } catch {} } return false; }

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mdedit-launch-')));
const work = path.join(tmp, 'work');
fs.mkdirSync(work);
fs.writeFileSync(path.join(work, 'one.md'), '# One\n\nfirst\n');
fs.writeFileSync(path.join(work, 'two.md'), '# Two\n\nsecond\n');
fs.writeFileSync(path.join(work, 'win.md'), '# Window\n');
// About 1.5 MB, much of it two-byte characters: more than one native message holds
fs.writeFileSync(path.join(work, 'big.md'), '# Big\n\n' + Array.from({ length: 17000 }, (_, i) => 'line ' + i + ' ' + 'é'.repeat(40)).join('\n\n') + '\n');

async function windowMode() {
  const app = new ChromeApp({
    origin: ORIGIN, profileDir: path.join(tmp, 'chrome-window'),
    handlers: { ...makeApi(), start: async ({ query }) => startFor(query, work) }, serve,
    appWindows: true,
    // App windows need a display: headless Chrome opens --app windows from a
    // second process as nothing (appWindows then falls back to an ordinary
    // window). Run under xvfb-run to check them.
    chrome: CHROMIUM, chromeArgs: process.env.DISPLAY ? ['--no-sandbox'] : ['--headless=new', '--no-sandbox'],
  });
  try {
    // Did chrome-app.js get the window from Chrome's --app (not its ordinary-window fallback)?
    let appTarget = null;
    const create = app._createAppTarget.bind(app);
    app._createAppTarget = async () => (appTarget = await create());
    const f = path.join(work, 'win.md');
    const win = await app.open('/?file=' + encodeURIComponent(f));
    const ev = async (e) => (await app._cdp.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }, win.sessionId)).result.value;
    // Loaded, and the page has finished starting (the folder-tree button is wired last)
    await until(async () => (await ev("document.querySelector('#editor h1') && document.querySelector('#editor h1').textContent")) === 'Window' && !(await ev("document.getElementById('btn-side').hidden")));
    check('window: the folder tree shows the file\'s folder', await until(async () => (await ev("document.querySelector('#sidepane .ft-root') && document.querySelector('#sidepane .ft-root').textContent")) === 'work'));
    check('window: the file in ?file= is open', (await ev("document.getElementById('filename').textContent")) === f);
    check('window: it is a Chrome app window (chrome-app.js appWindows found it)', appTarget !== null);
    await ev(`(() => { document.querySelector('[data-mode="source"]').click(); const t = document.querySelector('textarea.source-edit'); t.value = '# Window\\n\\nsaved\\n'; t.dispatchEvent(new Event('input', { bubbles: true })); document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })); })()`);
    check('window: Ctrl+S saves through node', await until(() => fs.readFileSync(f, 'utf8') === '# Window\n\nsaved\n'), JSON.stringify(fs.readFileSync(f, 'utf8')));
  } finally {
    await app.close();
  }
}

async function tabMode() {
  // The app copied into extension/; the host file goes to a throwaway config folder
  execFileSync(process.execPath, [path.join(HERE, 'launch'), '--install-extension'], { env: { ...process.env, XDG_CONFIG_HOME: path.join(tmp, 'config') }, stdio: 'ignore' });
  const id = JSON.parse(fs.readFileSync(path.join(tmp, 'config', 'google-chrome', 'NativeMessagingHosts', HOST_NAME + '.json'), 'utf8')).allowed_origins[0].split('/')[2];
  const profile = path.join(tmp, 'chrome-tab');
  fs.mkdirSync(path.join(profile, 'NativeMessagingHosts'), { recursive: true });
  // launch starts with #!/usr/bin/node; run it with this node, with HOME in tmp
  const host = path.join(tmp, 'host');
  fs.writeFileSync(host, `#!/bin/sh\nHOME='${tmp}' exec '${process.execPath}' '${path.join(HERE, 'launch')}' "$@" 2>>'${path.join(tmp, 'host.log')}'\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(profile, 'NativeMessagingHosts', HOST_NAME + '.json'), JSON.stringify({
    name: HOST_NAME, description: 'check', path: host, type: 'stdio', allowed_origins: [`chrome-extension://${id}/`],
  }));
  // Relative links are relative to the folder that contains the checkout
  const rel = (f) => path.relative(path.dirname(fs.realpathSync(HERE)), f).split(path.sep).map(encodeURIComponent).join('/');
  const page = `<!doctype html><title>links</title>
    <a id="one" target="_blank" href="web+mdedit:${rel(path.join(work, 'one.md'))}">one (relative)</a>
    <a id="two" target="_blank" href="web+mdedit://${path.join(work, 'two.md')}?view">two (absolute, view)</a>
    <a id="big" target="_blank" href="web+mdedit://${path.join(work, 'big.md')}">big</a>
    <a id="nodir" target="_blank" href="web+mdedit:///no/such/folder/x.md">missing folder</a>
    <iframe id="frame" src="chrome-extension://${id}/tab.html"></iframe>`;
  const server = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(page); }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const ext = path.join(HERE, 'extension');
  // pflagerd/workbench's extension, if it is checked out next to this one
  // (or WORKBENCH_EXT names its extension/ folder): its panels frame tab.html
  const wb = process.env.WORKBENCH_EXT || path.join(HERE, '..', 'workbench', 'extension');
  const exts = fs.existsSync(path.join(wb, 'manifest.json')) ? [ext, wb] : [ext];
  // channel 'chromium': the full browser in its new headless mode; Playwright's default
  // headless shell cannot load extensions (https://playwright.dev/docs/chrome-extensions)
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true, channel: 'chromium', executablePath: process.env.PW_CHROMIUM || undefined,
    args: ['--disable-extensions-except=' + exts.join(','), '--load-extension=' + exts.join(',')],
  });
  try {
    await sleep(2000);
    const p = await ctx.newPage();
    await p.goto(`http://localhost:${server.address().port}/`);
    const open = async (sel) => {
      const [tab] = await Promise.all([ctx.waitForEvent('page'), p.click(sel)]);
      tab.on('console', (m) => process.env.DEBUG && console.log('  console:', m.text())); tab.on('pageerror', (e) => process.env.DEBUG && console.log('  pageerror:', e.message));
      await tab.waitForLoadState();
      return tab;
    };

    const one = await open('#one');
    await one.waitForFunction(() => document.querySelector('#editor h1'), null, { timeout: 15000 }).catch(() => {});
    check('tab: a click on a web+mdedit: link opens the editor as a tab of the extension', one.url().startsWith(`chrome-extension://${id}/tab.html`), one.url());
    check('tab: the relative link\'s file is open', (await one.textContent('#filename')) === path.join(work, 'one.md'), await one.textContent('#filename'));
    check('tab: the tab\'s title is the file\'s name', (await one.title()).startsWith('one.md'), await one.title());
    await one.click('[data-mode="source"]');
    await one.locator('textarea.source-edit').evaluate((el) => { el.value = '# One\n\nedited\n'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await one.keyboard.press('Control+s');
    check('tab: Ctrl+S saves through the native host', await until(() => fs.readFileSync(path.join(work, 'one.md'), 'utf8') === '# One\n\nedited\n'));

    // A click on a file in the folder tree opens it as another tab
    await one.waitForSelector('#sidepane .ft-row', { timeout: 10000 }).catch(() => {});
    const [fromTree] = await Promise.all([ctx.waitForEvent('page', { timeout: 10000 }).catch(() => null), one.locator('#sidepane .ft-row', { hasText: 'win.md' }).click().catch(() => {})]);
    if (fromTree)
      await fromTree.waitForFunction(() => document.querySelector('#editor h1'), null, { timeout: 15000 }).catch(() => {});
    const treeName = fromTree ? await fromTree.textContent('#filename') : '(no new tab)';
    check('tab: a click in the folder tree opens the file as another tab', treeName === path.join(work, 'win.md') && (await one.textContent('#filename')) === path.join(work, 'one.md'), treeName);

    const two = await open('#two');
    await two.waitForFunction(() => document.querySelector('#editor h1'), null, { timeout: 15000 }).catch(() => {});
    check('tab: an absolute link with ?view opens in another tab, in Preview', (await two.textContent('#filename')) === path.join(work, 'two.md') && await two.locator('#editor.mode-preview').count() === 1);

    const big = await open('#big');
    const want = fs.readFileSync(path.join(work, 'big.md'), 'utf8').length;
    const len = () => big.evaluate(() => document.querySelector('[data-mode="source"]').click() || document.querySelector('textarea.source-edit').value.length);
    await until(async () => (await len()) >= want - 2, 20000);
    const got = await len();
    check('tab: a file over native messaging\'s 1 MB limit arrives whole', Math.abs(got - want) <= 1, `${got} of ${want}`);

    const nodir = await open('#nodir');
    await nodir.waitForFunction(() => /Could not open/.test(document.getElementById('status').textContent), null, { timeout: 15000 }).catch(() => {});
    check('tab: a link into a missing folder is reported', /does not exist/.test(await nodir.textContent('#status')), await nodir.textContent('#status'));

    const frame = p.frames().find((f) => f.url().startsWith(`chrome-extension://${id}/`));
    const framed = frame ? await frame.evaluate(() => document.documentElement.textContent).catch((e) => String(e)) : '(no frame)';
    check('tab: tab.html refuses to run in another page\'s frame', /only runs as a tab/.test(framed), framed.slice(0, 80));

    if (exts.length > 1) {
      const WB = 'chrome-extension://eplpknohkbedmgnfakaoiekcoolfalmb';
      const w = await ctx.newPage();
      await w.goto(WB + '/workbench.html');
      const src = `chrome-extension://${id}/tab.html?link=` + encodeURIComponent('web+mdedit://' + path.join(work, 'two.md'));
      await w.evaluate((u) => { const f = document.createElement('iframe'); f.id = 'mdedit-check'; f.src = u; document.body.appendChild(f); }, src);
      let inWb = null;
      await until(async () => {
        const fr = w.frames().find((f) => f.url().startsWith(`chrome-extension://${id}/tab.html`));
        inWb = fr && await fr.evaluate(() => document.getElementById('filename') && document.getElementById('filename').textContent);
        return inWb === path.join(work, 'two.md');
      }, 15000);
      check('workbench: a workbench panel can frame tab.html, and the file opens there', inWb === path.join(work, 'two.md'), inWb);
    } else console.log('SKIP  workbench: no pflagerd/workbench checkout next to this one');
  } finally {
    await ctx.close();
    server.close();
  }
}

(async () => {
  await windowMode();
  await tabMode();
  if (process.env.DEBUG) console.log(fs.readFileSync(path.join(tmp, 'host.log'), 'utf8')); else fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
