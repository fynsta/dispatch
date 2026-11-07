
import { language } from '../text/words.ts'
import { escapeHtml as escape } from '../text/escape.ts'

/*
 * The page the browser shows when Google or Microsoft redirects back after sign-in: whether it worked, what the provider
 * left out, and a prompt to return to Dispatch. It uses Dispatch's colours and type (ui/src/styles.css) and its stamp
 * (assets/logo.svg), all inline; the page loads nothing, because the app's fonts and assets aren't served by name.
 */

export const STAMP = `<svg viewBox="119 119 786 786" aria-hidden="true"><path fill="var(--accent)" d="M153.6 119.47H183.47A34.13 34.13 0 0 0 251.73 119.47H281.6A34.13 34.13 0 0 0 349.87 119.47H379.73A34.13 34.13 0 0 0 448 119.47H477.87A34.13 34.13 0 0 0 546.13 119.47H576A34.13 34.13 0 0 0 644.27 119.47H674.13A34.13 34.13 0 0 0 742.4 119.47H772.27A34.13 34.13 0 0 0 840.53 119.47H870.4A34.13 34.13 0 0 0 904.53 153.6V183.47A34.13 34.13 0 0 0 904.53 251.73V281.6A34.13 34.13 0 0 0 904.53 349.87V379.73A34.13 34.13 0 0 0 904.53 448V477.87A34.13 34.13 0 0 0 904.53 546.13V576A34.13 34.13 0 0 0 904.53 644.27V674.13A34.13 34.13 0 0 0 904.53 742.4V772.27A34.13 34.13 0 0 0 904.53 840.53V870.4A34.13 34.13 0 0 0 870.4 904.53H840.53A34.13 34.13 0 0 0 772.27 904.53H742.4A34.13 34.13 0 0 0 674.13 904.53H644.27A34.13 34.13 0 0 0 576 904.53H546.13A34.13 34.13 0 0 0 477.87 904.53H448A34.13 34.13 0 0 0 379.73 904.53H349.87A34.13 34.13 0 0 0 281.6 904.53H251.73A34.13 34.13 0 0 0 183.47 904.53H153.6A34.13 34.13 0 0 0 119.47 870.4V840.53A34.13 34.13 0 0 0 119.47 772.27V742.4A34.13 34.13 0 0 0 119.47 674.13V644.27A34.13 34.13 0 0 0 119.47 576V546.13A34.13 34.13 0 0 0 119.47 477.87V448A34.13 34.13 0 0 0 119.47 379.73V349.87A34.13 34.13 0 0 0 119.47 281.6V251.73A34.13 34.13 0 0 0 119.47 183.47V153.6A34.13 34.13 0 0 0 153.6 119.47Z"/><path fill="var(--accent-fg)" fill-rule="evenodd" d="M204.8 204.8H819.2V819.2H204.8Z M221.87 221.87V802.13H802.13V221.87Z"/><path fill="var(--accent-fg)" d="M384 341.33H486.4A170.67 170.67 0 0 1 486.4 682.67H384A17.07 17.07 0 0 1 366.93 665.6V358.4A17.07 17.07 0 0 1 384 341.33Z"/></svg>`

// Lucide's check and x icons, the same marks the account settings use for allowed and not allowed.
const icon = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const CHECK = icon('<path d="M20 6 9 17l-5-5"/>')
const CROSS = icon('<path d="M18 6 6 18M6 6l12 12"/>')

const STYLE = `
:root {
  --bg: #f6f8fa; --raised: #ffffff; --line: #e2e7eb; --chip: #edf1f5;
  --fg: #192127; --muted: #525e66; --danger: #b42318; --accent: #245acb; --accent-fg: #ffffff;
  --shadow: 0 24px 64px rgba(25, 33, 39, 0.10), 0 2px 8px rgba(25, 33, 39, 0.05);
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0e1215; --raised: #192025; --line: #283038; --chip: #232b32;
    --fg: #e6ebee; --muted: #a3aeb5; --danger: #ff9b8f; --accent: #8cadf8; --accent-fg: #0d1520;
    --shadow: 0 24px 64px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.06);
    color-scheme: dark;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
  background: var(--bg); color: var(--fg);
  font: 14px/1.5 'DM Sans Variable', 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
  -webkit-font-smoothing: antialiased;
}
main {
  width: 100%; max-width: 420px; padding: 32px; border-radius: 14px;
  background: var(--raised); box-shadow: var(--shadow); text-align: center;
  animation: rise 360ms cubic-bezier(0.16, 1, 0.3, 1);
}
@keyframes rise { from { opacity: 0; transform: translateY(8px); } }
@media (prefers-reduced-motion: reduce) { main { animation: none; } }
.stamp { position: relative; width: 56px; height: 56px; margin: 0 auto 20px; }
.stamp > svg { width: 100%; height: 100%; display: block; }
.badge {
  position: absolute; right: -6px; bottom: -6px; width: 24px; height: 24px; border-radius: 999px;
  display: grid; place-items: center; background: var(--accent); color: var(--accent-fg); border: 3px solid var(--raised);
}
.failed .badge { background: var(--danger); }
.badge svg { width: 12px; height: 12px; }
h1 {
  margin: 0 0 8px; font: 700 24px/1.2 'Manrope Variable', 'Manrope', 'DM Sans Variable', -apple-system, sans-serif;
  letter-spacing: -0.035em;
}
p { margin: 0; color: var(--muted); }
.failed p { color: var(--fg); }
ul { list-style: none; margin: 16px 0 0; padding: 0; text-align: left; border: 1px solid var(--line); border-radius: 8px; }
li { display: flex; gap: 8px; align-items: center; padding: 8px 12px; }
li + li { border-top: 1px solid var(--line); }
li svg { flex: none; width: 14px; height: 14px; color: var(--danger); }
footer { margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--line); color: var(--muted); font-size: 13px; }
`

/** Renders the page: `title`, a line of `text` below it, the `list` of what the provider left out (if any) and a `footer`. `failed` marks a sign-in that didn't work. */
export const notice = ({ title, text = '', list = [], footer = '', failed = false }: { title: string; text?: string; list?: string[]; footer?: string; failed?: boolean }) =>
  `<!doctype html><html lang="${language()}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Dispatch</title><style>${STYLE}</style>` +
  `<body><main class="${failed ? 'failed' : ''}"><div class="stamp">${STAMP}<span class="badge">${failed ? CROSS : CHECK}</span></div>` +
  `<h1>${escape(title)}</h1>${text && `<p>${escape(text)}</p>`}` +
  `${list.length ? `<ul>${list.map((what) => `<li>${CROSS}<span>${escape(what)}</span></li>`).join('')}</ul>` : ''}` +
  `${footer && `<footer>${escape(footer)}</footer>`}</main></body></html>`
