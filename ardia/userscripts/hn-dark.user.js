// ==UserScript==
// @name        Hacker News Dark
// @namespace   local.hn-dark
// @match       https://news.ycombinator.com/*
// @run-at      document-start
// @inject-into content
// @noframes
// @grant       none
// @version     1.1
// @description Follow system appearance or keep Hacker News dark with the footer switch.
// ==/UserScript==

const key = 'hn-dark.always';
const style = document.createElement('style');
style.id = 'hn-dark-style';
style.textContent = `
:root {
  color-scheme: dark;
  --bg: #121211;
  --panel: #1b1b19;
  --raised: #262623;
  --line: #34342f;
  --text: #dcdcd4;
  --strong: #f0f0ea;
  --muted: #8b8b83;
  --accent: #ff7a1a;
}

html, body { background: var(--bg) !important; color: var(--muted); }
#hnmain, table[bgcolor="#f6f6ef"] { background: var(--panel) !important; }
body, td, .default, .title, .subtext, .subtext td, .yclinks, .comhead { color: var(--muted); }

/* Header bar: dark with an orange rule instead of a solid orange block. */
td[bgcolor="#ff6600"] {
  background: var(--raised) !important;
  border-bottom: 2px solid var(--accent);
}
td[bgcolor="#ff6600"] img { border-color: var(--accent) !important; }
.pagetop, .pagetop a:link, .pagetop a:visited { color: var(--text) !important; }
.hnname a:link, .hnname a:visited { color: var(--strong) !important; }
.topsel a:link, .topsel a:visited { color: var(--accent) !important; }

a:link { color: var(--strong); }
a:visited { color: var(--muted); }
.titleline > a:link { color: var(--strong); }
.titleline > a:visited { color: var(--muted); }
.subtext a:link, .subtext a:visited, .comhead a:link, .comhead a:visited,
.hnmore a:link, .hnmore a:visited { color: var(--muted); }
.subtext a:hover, .comhead a:hover, .pagetop a:hover { color: var(--accent) !important; }
.morelink { color: var(--text) !important; }

/* Comments. HN greys out downvoted text; fade it on dark instead. */
.commtext, .commtext.c00, .c00 a:link, .toptext { color: var(--text) !important; }
.commtext a:link { color: #9ec5ff !important; }
.commtext a:visited { color: #b9a6e8 !important; }
[class~="c5a" i] { opacity: .85; }
[class~="c73" i] { opacity: .72; }
[class~="c82" i] { opacity: .62; }
[class~="c88" i] { opacity: .56; }
[class~="c9c" i] { opacity: .48; }
[class~="cae" i] { opacity: .4; }
[class~="cbe" i] { opacity: .33; }
[class~="cce" i] { opacity: .27; }
[class~="cdd" i] { opacity: .2; }
.commtext [class], .commtext a { opacity: 1; }

pre, code { color: var(--text); }
pre { background: var(--raised); border-radius: 4px; padding: 6px 8px; }

.reply a:link, .reply a:visited { color: var(--muted) !important; }

/* The footer rule is an empty orange cell. */
td[bgcolor="#ff6600"]:empty { background: var(--line) !important; border: 0; }

/* Forms. */
input, textarea, select {
  background: var(--raised) !important;
  color: var(--text) !important;
  border: 1px solid var(--line) !important;
  border-radius: 3px;
}
input[type="submit"] { cursor: pointer; }
input[readonly] { background: transparent !important; border: none !important; color: var(--muted) !important; }
font[color="#3c963c"] { color: #6fcf6f !important; }

::selection { background: #ff7a1a55; }
`;

const button = document.createElement('button');
button.id = 'hn-dark-toggle';
button.type = 'button';
button.style.cssText = 'font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-decoration:underline';

function apply(always) {
  style.media = always ? 'all' : '(prefers-color-scheme: dark)';
  button.textContent = always ? 'Dark mode: always' : 'Dark mode: system';
  button.title = always ? 'Follow system appearance' : 'Always use dark mode';
}

apply(false);
try {
  apply(localStorage.getItem(key) === 'true');
} catch {
  // Storage may be blocked. The switch still works on this page.
}

function attachStyle() {
  (document.head || document.documentElement).append(style);
}

if (document.documentElement) attachStyle();
else {
  const observer = new MutationObserver(() => {
    if (!document.documentElement) return;
    observer.disconnect();
    attachStyle();
  });
  observer.observe(document, { childList: true });
}

button.addEventListener('click', () => {
  const always = style.media !== 'all';
  apply(always);
  try {
    if (always) localStorage.setItem(key, 'true');
    else localStorage.removeItem(key);
  } catch {
    button.title = 'Storage blocked. This setting applies to this page only.';
  }
});

window.addEventListener('storage', (event) => {
  if (event.key === key || event.key === null) apply(event.newValue === 'true');
});

function addToggle() {
  document.querySelector('.yclinks')?.append(' | ', button);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', addToggle, { once: true });
} else addToggle();
