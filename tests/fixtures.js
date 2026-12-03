// Playwright fixtures: the editor's page as launch serves it in window mode,
// with no Chrome of launch's own and no server.
//   • every request to http://markdown-wysiwyg-editor.localhost/ is answered
//     from this checkout by launch's own serve() (Playwright's route());
//   • window.chromeApp, which chrome-app.js would inject, calls api.js (and
//     launch's "start") in this node process (Playwright's exposeBinding()).
// So the checks drive the same page, with the same file work, as a person
// does in window mode. tests/check-launch.js checks the two real modes
// (chrome-app.js, and the extension with its native messaging host).
//
// Use: const { test, expect, workDir } = require('./fixtures');
// workDir is a new temporary folder for files the checks make.
const fs = require('fs');
const os = require('os');
const path = require('path');
const base = require('@playwright/test');
const { serve, startFor, ORIGIN } = require('../launch');
const { makeApi } = require('../api');

const workDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mdedit-checks-')));

// window.chromeApp, as chrome-app.js defines it, over a Playwright binding
const CLIENT = `(() => {
  if (window.chromeApp) return;
  const listeners = new Map();
  window.chromeApp = {
    mode: 'window',
    async call(op, args = {}) {
      const r = await window.__mdeditCall(op, args);
      if (r.error !== null) throw new Error(r.error);
      return r.result;
    },
    post(op, args = {}) { window.__mdeditCall(op, args); },
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    },
    _event(name, data) { for (const fn of listeners.get(name) || []) fn(data); },
  };
})();`;

const test = base.test.extend({
  context: async ({ context }, use) => {
    const api = { ...makeApi(), start: async ({ query }) => startFor(query, workDir) };
    await context.route(ORIGIN + '/**', async (route) => {
      const res = await serve(new URL(route.request().url()));
      if (!res) { await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }); return; }
      await route.fulfill({ status: res.status || 200, headers: { 'Cache-Control': 'no-store', ...res.headers }, body: res.body });
    });
    await context.exposeBinding('__mdeditCall', async (_source, op, args) => {
      try {
        if (!Object.hasOwn(api, op)) throw new Error('Unknown operation: ' + op);
        return { error: null, result: await api[op](args || {}) };
      } catch (e) {
        return { error: String((e && e.message) || e), result: null };
      }
    });
    await context.addInitScript(CLIENT);
    await use(context);
  },
});

module.exports = { test, expect: base.expect, workDir, ORIGIN };
