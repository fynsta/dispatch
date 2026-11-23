import { language } from '../text/words.ts'
import { escapeHtml as escape } from '../text/escape.ts'
import { CHECK_PATH, icon, PAGE_STYLE, STAMP } from '../pages.ts'

/*
 * The page the browser shows when Google or Microsoft redirects back after sign-in: whether it worked, what the provider
 * left out, and a prompt to return to Dispatch.
 */

// The same marks the account settings use for allowed and not allowed.
const CHECK = icon(CHECK_PATH)
const CROSS = icon('<path d="M18 6 6 18M6 6l12 12"/>')

const STYLE = `${PAGE_STYLE}
body { display: grid; place-items: center; padding: 24px; }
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
h1 { margin: 0 0 8px; font-size: 24px; font-weight: 700; line-height: 1.2; letter-spacing: -0.035em; }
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
