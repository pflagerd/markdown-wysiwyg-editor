// markdown-wysiwyg-editor extension: the first script of the tab page
// (tab.html, which launch --install-extension makes from index.html).
// Defines window.chromeApp with the same API that chrome-app.js injects in
// window mode, so js/app.js does not know which mode it is in:
//   chromeApp.call(op, args) → Promise, chromeApp.post(op, args),
//   chromeApp.on(event, fn), chromeApp.mode ('tab' here, 'window' there),
// and, here only, chromeApp.openLink(link) to open a link as another tab.
//
// Each tab talks to its own native messaging host process (launch, role
// "api"), which answers with api.js. The page's first call is
// start({ query: location.search }), which turns ?link=web+mdedit:... into
// the file to open.
(() => {
  if (window.chromeApp) return;
  const HOST = 'pflagerd_markdown_wysiwyg_editor';

  // tab.html is web-accessible (a web+mdedit: link on any page navigates to
  // it), so refuse to run inside another page's frame: that page could
  // otherwise show your files under its own controls. The exception is the
  // workbench (pflagerd/workbench), an extension whose panels hold apps:
  // every frame above this one must be the workbench (or this extension).
  // location.ancestorOrigins lists them:
  // https://html.spec.whatwg.org/multipage/nav-history-apis.html#dom-location-ancestororigins
  // The workbench's ID is fixed by the "key" in its manifest; it is also
  // listed under web_accessible_resources → extension_ids in manifest.json.
  const FRAME_ANCESTORS = [location.origin, 'chrome-extension://eplpknohkbedmgnfakaoiekcoolfalmb'];
  if (window.top !== window) {
    const ok = location.ancestorOrigins.length > 0 && [...location.ancestorOrigins].every(o => FRAME_ANCESTORS.includes(o));
    if (!ok) {
      window.stop();
      document.documentElement.textContent = 'markdown-wysiwyg-editor only runs as a tab of its own.';
      throw new Error('framed');
    }
  }

  // A link that asks for ?window: hand it to the background worker (which
  // has the host start a separate window) and leave this tab. Clicked
  // without target="_blank", this page replaced the one with the link: go
  // back to it; otherwise close this extra tab.
  const link = new URLSearchParams(location.search).get('link') || '';
  if (window.top === window && /[?&]window(=|&|#|$)/.test(link)) {
    chrome.runtime.sendMessage({ link });
    window.stop();
    if (history.length > 1) history.back(); else window.close();
    throw new Error('handed to a separate window');
  }

  const pending = new Map(), listeners = new Map(), pieces = new Map();
  let dead = null, nextId = 1;   // dead: why the host went away

  function fail(why) {
    dead = why;
    for (const p of pending.values()) p.reject(new Error(why));
    pending.clear();
  }

  const port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener(msg => {
    if (!msg) return;
    if (typeof msg.event === 'string') {
      for (const fn of listeners.get(msg.event) || []) { try { fn(msg.data); } catch (err) { console.error(err); } }
      return;
    }
    // A long answer comes in pieces (see "Long answers" in launch)
    if (typeof msg.piece === 'string') { pieces.set(msg.id, (pieces.get(msg.id) || '') + msg.piece); return; }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error != null) { p.reject(new Error(msg.error)); return; }
    if (msg.pieces) { const text = pieces.get(msg.id) || 'null'; pieces.delete(msg.id); p.resolve(JSON.parse(text)); return; }
    p.resolve(msg.result);
  });
  port.onDisconnect.addListener(() => {
    const why = (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'disconnected';
    fail(`its native host is not running (${why}). Run  ./launch --install-extension  in your markdown-wysiwyg-editor checkout, then reload this tab.`);
    for (const fn of listeners.get('host-gone') || []) { try { fn(why); } catch (err) { console.error(err); } }
  });
  port.postMessage({ role: 'api' });

  window.chromeApp = {
    mode: 'tab',
    call(op, args = {}) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        if (dead) { reject(new Error(dead)); return; }
        pending.set(id, { resolve, reject });
        port.postMessage({ id, op, args });
      });
    },
    post(op, args = {}) { if (!dead) port.postMessage({ id: 0, op, args }); },
    // Open a web+mdedit: link as another tab (background.js), as a click on one does
    openLink(l) { chrome.runtime.sendMessage({ link: l }); },
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    },
  };
})();
