// Files through node (api.js), as when launch runs the editor: opening a
// file named in the page's query, saving it, refusing to overwrite a file
// changed on disk, Save As through the dialog, ?view, and what launch's
// serve() refuses to hand out.
const fs = require('fs');
const path = require('path');
const { test, expect, workDir } = require('./fixtures');
const { serve, ORIGIN } = require('../launch');

const q = (p) => encodeURIComponent(p).replace(/%2F/g, '/');
const ready = (page) => page.waitForFunction(() => typeof window.Markdown !== 'undefined' && document.querySelector('.md-block'));

async function setSource(page, text) {
  await page.locator('[data-mode="source"]').click();
  await page.locator('textarea.source-edit').evaluate((el, value) => {
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
}

test('opens the file in ?file= and saves it in place with Ctrl+S', async ({ page }) => {
  const f = path.join(workDir, 'save-me.md');
  fs.writeFileSync(f, '# Hello\n\nfirst\n');
  await page.goto('/?file=' + q(f));
  await ready(page);
  await expect(page.locator('#editor h1')).toHaveText('Hello');
  await expect(page.locator('#filename')).toHaveText(f);
  await expect(page).toHaveTitle(/^save-me\.md/);

  await setSource(page, '# Hello\n\nsecond\n');
  await expect(page.locator('#dirty')).toHaveCSS('visibility', 'visible');
  await page.keyboard.press('Control+s');
  await expect(page.locator('#dirty')).toHaveCSS('visibility', 'hidden');
  expect(fs.readFileSync(f, 'utf8')).toBe('# Hello\n\nsecond\n');
});

test('a file changed on disk is not overwritten without asking', async ({ page }) => {
  const f = path.join(workDir, 'changed.md');
  fs.writeFileSync(f, 'one\n');
  await page.goto('/?file=' + q(f));
  await ready(page);
  fs.writeFileSync(f, 'changed elsewhere\n');
  const t = new Date(Date.now() + 5000); fs.utimesSync(f, t, t);   // a different mtime, whatever the clock's resolution

  await setSource(page, 'mine\n');
  let asked = null;
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await page.keyboard.press('Control+s');
  await expect.poll(() => asked).toContain('changed on disk');
  expect(fs.readFileSync(f, 'utf8')).toBe('changed elsewhere\n');

  page.once('dialog', (d) => d.accept());
  await page.keyboard.press('Control+s');
  await expect.poll(() => fs.readFileSync(f, 'utf8')).toBe('mine\n');
});

test('a file that does not exist yet is created by the first save', async ({ page }) => {
  const f = path.join(workDir, 'brand-new.md');
  await page.goto('/?file=' + q(f));
  await page.waitForFunction(() => typeof window.Markdown !== 'undefined');
  await expect(page.locator('#status')).toContainText('created when you save');
  await setSource(page, '# New\n');
  await page.keyboard.press('Control+s');
  await expect.poll(() => fs.existsSync(f) && fs.readFileSync(f, 'utf8')).toBe('# New\n');
});

test('Save As writes through the dialog, starting in the ?dir= folder', async ({ page }) => {
  const d = fs.mkdtempSync(path.join(workDir, 'dir-'));
  await page.goto('/?dir=' + q(d));
  await ready(page);
  await setSource(page, '# Saved as\n');
  await page.keyboard.press('Control+Shift+s');
  const dlg = page.locator('dialog.file-dialog');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.fd-dir')).toHaveValue(d);
  await dlg.locator('.fd-file').fill('out.md');
  await dlg.locator('.fd-ok').click();
  await expect(dlg).toHaveCount(0);
  expect(fs.readFileSync(path.join(d, 'out.md'), 'utf8')).toBe('# Saved as\n');
  await expect(page.locator('#filename')).toHaveText(path.join(d, 'out.md'));
});

test('Open lists the folder and opens the chosen file', async ({ page }) => {
  const d = fs.mkdtempSync(path.join(workDir, 'open-'));
  fs.writeFileSync(path.join(d, 'a.md'), '# Alpha\n');
  fs.mkdirSync(path.join(d, 'sub'));
  await page.goto('/?dir=' + q(d));
  await ready(page);
  await page.keyboard.press('Control+o');
  const dlg = page.locator('dialog.file-dialog');
  await expect(dlg.locator('.fd-list li')).toHaveText(['sub', 'a.md']);
  await dlg.locator('.fd-list li', { hasText: 'a.md' }).dblclick();
  await expect(dlg).toHaveCount(0);
  await expect(page.locator('#editor h1')).toHaveText('Alpha');
});

test('?view opens in Preview', async ({ page }) => {
  const f = path.join(workDir, 'view.md');
  fs.writeFileSync(f, '# Look\n');
  await page.goto('/?file=' + q(f) + '&view');
  await ready(page);
  await expect(page.locator('#editor.mode-preview')).toBeVisible();
  await expect(page.locator('[data-mode="preview"]')).toHaveClass(/active/);
});

test('theme button flips Light and Dark, one click each way', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await ready(page);
  const theme = () => page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  await page.evaluate(() => localStorage.removeItem('theme'));
  await page.reload();
  await ready(page);
  expect(await theme()).toBeNull();   // follows Chrome until clicked
  await expect(page.locator('#btn-theme')).toHaveAttribute('title', 'Theme: Light (follows Chrome). Click for Dark');
  await page.locator('#btn-theme').click();
  expect(await theme()).toBe('dark');
  await expect(page.locator('#btn-theme')).toHaveAttribute('title', 'Theme: Dark. Click for Light');
  await page.locator('#btn-theme').click();
  expect(await theme()).toBe('light');
  await page.locator('#btn-theme').click();
  expect(await theme()).toBe('dark');

  // The saved Dark is applied before app.js runs (js/theme.js in <head>)
  await page.addInitScript(() => document.addEventListener('readystatechange', () => {
    if (document.readyState === 'interactive')
      window.__earlyTheme = document.documentElement.getAttribute('data-theme');
  }));
  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => window.__earlyTheme)).toBe('dark');
});

test('serve() hands out only the app\'s own files', async () => {
  const get = async (p) => serve(new URL(ORIGIN + p));
  expect(await get('/')).not.toBeNull();
  expect(await get('/js/app.js')).not.toBeNull();
  expect(await get('/vendor/katex/katex.min.js')).not.toBeNull();
  for (const bad of ['/launch', '/api.js', '/%00', '/js/%2e%2e/launch', '/vendor/../launch', '/%E0%A4%A', '/package.json']) {
    expect(await get(bad), bad).toBeNull();
  }
});

test('the folder tree shows the file\'s folder and opens a clicked file', async ({ page }) => {
  const d = fs.mkdtempSync(path.join(workDir, 'tree-'));
  fs.writeFileSync(path.join(d, 'a.md'), '# Alpha\n');
  fs.mkdirSync(path.join(d, 'sub'));
  fs.writeFileSync(path.join(d, 'sub', 'b.md'), '# Beta\n');
  await page.goto('/?file=' + q(path.join(d, 'a.md')));
  await ready(page);
  const tree = page.locator('#sidepane .filetree');
  await expect(tree.locator('.ft-root')).toHaveText(path.basename(d));
  await expect(tree.locator('.ft-tree > li > .ft-row .ft-name')).toHaveText(['sub', 'a.md']);
  await expect(tree.locator('li.sel .ft-name')).toHaveText('a.md');

  await tree.locator('.ft-row', { hasText: 'sub' }).click();
  await tree.locator('.ft-row', { hasText: 'b.md' }).click();
  await expect(page.locator('#editor h1')).toHaveText('Beta');
  await expect(page.locator('#filename')).toHaveText(path.join(d, 'sub', 'b.md'));
  // The tree follows the file into its folder
  await expect(tree.locator('.ft-root')).toHaveText('sub');

  // Hidden with the toolbar button (and remembered)
  await page.locator('#btn-side').click();
  await expect(page.locator('#sidepane')).toBeHidden();
  await page.reload();
  await ready(page);
  await expect(page.locator('#sidepane')).toBeHidden();
  await page.keyboard.press('Control+Alt+p');
  await expect(page.locator('#sidepane')).toBeVisible();
});
