// theme.js: loaded in <head>, before anything is drawn, so a theme chosen
// with the toolbar's theme button (Light or Dark; js/app.js) shows without
// a flash of the other one. With none chosen (no data-theme), the theme
// follows Chrome's light or dark mode through prefers-color-scheme in
// css/app.css.
try {
  const t = localStorage.getItem('theme');
  if (t === 'light' || t === 'dark')
    document.documentElement.setAttribute('data-theme', t);
} catch (_) {}
