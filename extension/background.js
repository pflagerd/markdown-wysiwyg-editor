// markdown-wysiwyg-editor extension: background service worker.
//
// Three ways a link arrives:
//   • a web+mdedit: link on any page: Chrome itself opens tab.html?link=...
//     once setup.html has registered the handler (no code here);
//   • content.js: a click on a web+mdedit: link in one of your local pages;
//   • the native host (role "listener"): launch --url, run by the desktop's
//     link handler from outside this browser, hands the link over a Unix
//     socket and the host forwards it here.
// The link is opened as a tab of its own (tab.html?link=...), one document
// per tab, unless it asks for ?window, in which case the host starts a
// separate window instead.
//
// The open native port also keeps this service worker alive (Chrome 105+):
// https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle

const HOST = 'pflagerd_markdown_wysiwyg_editor';
let port = null;
let retryMs = 1000;

const wantsWindow = link => /[?&]window(=|&|#|$)/.test(link);

function openLink(link) {
  if (wantsWindow(link)) {
    if (port) port.postMessage({ window: link });
    else console.error('native host not connected; cannot open a window for', link);
    return;
  }
  chrome.tabs.create({ url: chrome.runtime.getURL('tab.html') + '?link=' + encodeURIComponent(link) });
}

function connect() {
  if (port) return;
  try {
    port = chrome.runtime.connectNative(HOST);
  } catch (e) {
    console.error('connectNative failed:', e);
    port = null;
    setTimeout(connect, retryMs);
    return;
  }
  port.onMessage.addListener(msg => {
    retryMs = 1000;
    if (msg && typeof msg.link === 'string') openLink(msg.link);
  });
  port.onDisconnect.addListener(() => {
    // e.g. the host is not installed yet, or launch was updated and exited
    console.warn('native host disconnected:', chrome.runtime.lastError && chrome.runtime.lastError.message);
    port = null;
    setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, 60000);
  });
  port.postMessage({ role: 'listener' });
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  // Only from this extension's own content script or pages
  if (sender.id === chrome.runtime.id && msg && typeof msg.link === 'string') openLink(msg.link);
});
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(details => {
  connect();
  // First install: offer to handle web+mdedit: links (needs a page, not a worker)
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') });
});
connect();
