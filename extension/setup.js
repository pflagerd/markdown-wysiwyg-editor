// Registers this extension's tab page as the handler for web+mdedit: links
// (navigator.registerProtocolHandler:
// https://html.spec.whatwg.org/multipage/system-state.html#custom-handlers).
// Chrome asks the user to allow it.
document.getElementById('register').addEventListener('click', () => {
  const status = document.getElementById('status');
  try {
    navigator.registerProtocolHandler('web+mdedit', chrome.runtime.getURL('tab.html') + '?link=%s');
    status.textContent = 'Asked Chrome. If a prompt appeared by the address bar, allow it; then try a web+mdedit: link.';
  } catch (e) {
    status.textContent = 'Chrome refused: ' + e.message;
  }
});
