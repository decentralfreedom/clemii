// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The only page anyone signed out gets: a GitHub sign-in button, nothing of
// the dashboard (no scripts, no data). Its styles are /auth/sign-in.css, so
// the Content Security Policy needs no inline style.

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export function signInPage({ message, retry = false, next }: { message?: string; retry?: boolean; next?: string }) {
  const href = `/auth/github${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<title>Sign in · clemii Insights</title>
<link rel="icon" href="/auth/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/auth/sign-in.css">
</head>
<body>
<main class="card">
  <svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><rect x="5" y="17" width="5" height="10" rx="1.5"/><rect x="13.5" y="11" width="5" height="16" rx="1.5"/><rect x="22" y="5" width="5" height="22" rx="1.5"/></svg>
  <h1>clemii Insights</h1>
  <p class="lead">${message ? escape(message) : "The owner's view of visits, downloads and installs. Sign in with the GitHub account the owner listed."}</p>
  <a class="button" href="${escape(href)}">${retry ? "Try again" : "Sign in with GitHub"}</a>
  <p class="note">Only aggregate daily counts. No visitor, Mac or person is identified here.</p>
</main>
</body>
</html>`;
}

export const signInCss = `:root{--bg:#f5f5f6;--card:#fff;--text:#15171a;--muted:#5d6670;--line:#e6e9eb;--button:#15171a;--button-text:#fff;--mark:#30cf43}
@media (prefers-color-scheme:dark){:root{--bg:#101114;--card:#1a1c20;--text:#f2f3f5;--muted:#a3aab2;--line:#2b2f35;--button:#f2f3f5;--button-text:#15171a}}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:var(--bg);color:var(--text);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif;-webkit-font-smoothing:antialiased}
body{display:grid;place-items:center;min-height:100vh;padding:16px}
.card{width:100%;max-width:400px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:32px 28px;text-align:center}
.mark{width:36px;height:36px;fill:var(--mark)}
h1{font-size:22px;line-height:1.25;letter-spacing:-.01em;margin:12px 0 8px}
.lead{color:var(--muted);margin:0 0 24px}
.button{display:inline-flex;align-items:center;justify-content:center;width:100%;height:40px;border-radius:8px;background:var(--button);color:var(--button-text);font-weight:600;text-decoration:none}
.button:focus-visible{outline:2px solid var(--mark);outline-offset:2px}
.note{color:var(--muted);font-size:13px;margin:20px 0 0}
`;

export const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#15171a"/><g fill="#30cf43"><rect x="7" y="17" width="4.5" height="9" rx="1.2"/><rect x="13.75" y="12" width="4.5" height="14" rx="1.2"/><rect x="20.5" y="7" width="4.5" height="19" rx="1.2"/></g></svg>`;
