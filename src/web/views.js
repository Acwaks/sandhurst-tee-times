export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function layout(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root { --bg:#f6f5f1; --card:#fff; --ink:#1d2a22; --muted:#6b736d; --line:#e2e0d8; --accent:#1f5135; --accent2:#c7861f; --warn:#fff4d6; --bad:#a33; }
@media (prefers-color-scheme: dark) { :root { --bg:#121513; --card:#1b201d; --ink:#e6ebe7; --muted:#9aa39d; --line:#2c332e; --accent:#5fae7f; --accent2:#e0a23b; --warn:#3a3218; --bad:#e77; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.45 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
header { background:var(--accent); color:#fff; padding:12px 16px; display:flex; gap:16px; align-items:center; flex-wrap:wrap; }
header a { color:#fff; text-decoration:none; opacity:.9; } header a.home { font-weight:700; opacity:1; margin-right:auto; }
main { max-width:760px; margin:0 auto; padding:16px; }
h1 { font-size:1.4rem; margin:.2em 0 .6em; } h2 { font-size:1.1rem; margin:1.4em 0 .5em; }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:12px 14px; margin:10px 0; }
.row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.muted { color:var(--muted); } .small { font-size:.85rem; }
.status { margin-left:auto; font-size:.8rem; padding:2px 8px; border-radius:99px; background:var(--line); }
.s-done { background:#d7efe0; color:#14532d; } .s-failed, .s-missed { background:#f8dada; color:#7a1d1d; } .s-watching, .s-running, .s-scheduled { background:#e3ecf8; color:#1e3a5f; }
.tag { font-size:.75rem; background:var(--accent2); color:#fff; padding:1px 6px; border-radius:6px; }
.result { margin-top:6px; font-weight:600; }
.btn { display:inline-block; background:var(--accent); color:#fff; border:0; border-radius:8px; padding:10px 16px; font:inherit; text-decoration:none; cursor:pointer; }
.btn.alt { background:var(--accent2); } .btn.small { padding:6px 12px; }
.link { background:none; border:0; color:var(--muted); text-decoration:underline; cursor:pointer; font:inherit; padding:0; }
.toggle { border:0; border-radius:99px; padding:6px 14px; font:inherit; cursor:pointer; }
.toggle.auto { background:var(--accent); color:#fff; } .toggle.notify { background:var(--line); color:var(--ink); }
.actions { display:flex; gap:10px; flex-wrap:wrap; }
.inline { display:inline; }
.form label { display:block; margin:10px 0; } .form .check { display:flex; gap:8px; align-items:center; }
.form input:not([type=checkbox]), .form select { display:block; width:100%; margin-top:4px; padding:9px; font:inherit; border:1px solid var(--line); border-radius:8px; background:var(--card); color:var(--ink); }
.two { display:grid; grid-template-columns:1fr 1fr; gap:10px; align-items:end; }
@media (max-width:520px) { .two { grid-template-columns:1fr; } }
fieldset { border:1px solid var(--line); border-radius:10px; margin:12px 0; padding:4px 12px 8px; } legend { padding:0 6px; color:var(--muted); }
table { width:100%; border-collapse:collapse; background:var(--card); } td { border-bottom:1px solid var(--line); padding:6px 8px; vertical-align:top; }
pre { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:10px; overflow-x:auto; font-size:.8rem; white-space:pre-wrap; }
.warn { background:var(--warn); padding:10px 12px; border-radius:8px; margin-bottom:10px; } .note { color:var(--muted); font-size:.9rem; margin-bottom:10px; }
code { background:var(--line); padding:1px 5px; border-radius:4px; }
</style></head><body>
<header><a class="home" href="/">⛳ Tee Times</a><a href="/friends">Partners</a><a href="/settings">Settings</a></header>
<main><h1>${esc(title)}</h1>${body}</main></body></html>`;
}
