import { STAMP } from '../accounts/notice.ts'
import { escapeHtml as escape } from '../mail/markdown.ts'

/*
 * The booking page a Dispatch server shows people booking time with the user (see booking.ts and AVAILABILITY.md). Made
 * here whole, with no font or script from elsewhere: links and forms do it all, and the one script, the server's own
 * (`ZONE_SCRIPT`), only puts the browser's time zone into the address. In Dispatch's colours, light or dark as the browser
 * is, in English or German as the browser asks.
 *
 * A link's page is one card in columns: whom it is with, how long and in which zone at the left, a month with the free days
 * marked in the middle, and the times of the day picked at the right; once a time is picked, what was picked at the left
 * and the form beside it. On a phone the columns stack.
 */

const GERMAN: Record<string, string> = {
  'Book time': 'Termin buchen',
  'Book time with': 'Termin buchen mit',
  'Book time with {name}': 'Termin mit {name} buchen',
  'How long': 'Dauer',
  'Time zone': 'Zeitzone',
  '{n} minutes': '{n} Minuten',
  '1 hour': '1 Stunde',
  '{n} hours': '{n} Stunden',
  Change: 'Ändern',
  'Earlier month': 'Früherer Monat',
  'Later month': 'Späterer Monat',
  'Days with free times': 'Tage mit freien Zeiten',
  'No times are free in the weeks ahead.': 'In den nächsten Wochen ist keine Zeit frei.',
  'Pick a day.': 'Wähle einen Tag.',
  'Your details': 'Deine Angaben',
  'Your name': 'Dein Name',
  'Your email': 'Deine E-Mail',
  'Guests (optional)': 'Gäste (optional)',
  'Up to two, who get the invitation too.': 'Bis zu zwei, die die Einladung auch bekommen.',
  'A note (optional)': 'Eine Notiz (optional)',
  'Only {name} reads it.': 'Nur {name} liest sie.',
  Book: 'Buchen',
  'The invitation comes by email.': 'Die Einladung kommt per E-Mail.',
  Back: 'Zurück',
  'You’re booked.': 'Du bist gebucht.',
  'with {name}': 'mit {name}',
  'The invitation is on its way to {address}.': 'Die Einladung ist unterwegs an {address}.',
  'That time was just taken.': 'Diese Zeit wurde gerade vergeben.',
  'Pick another.': 'Wähle eine andere.',
  'Try again later.': 'Versuche es später noch einmal.',
  'Please give your name and an email address, and at most two guests.': 'Bitte gib deinen Namen und eine E-Mail-Adresse an, und höchstens zwei Gäste.',
  'No mail reaches {address}.': 'An {address} kommt keine E-Mail an.',
  'Is it spelt right?': 'Ist sie richtig geschrieben?',
  'This link is closed.': 'Dieser Link ist geschlossen.',
  'It can’t be booked any more.': 'Darüber kann nicht mehr gebucht werden.',
  'Cancel this meeting?': 'Diesen Termin absagen?',
  'Cancel meeting': 'Termin absagen',
  'Everyone invited is told.': 'Alle Eingeladenen erfahren es.',
  'Cancelled.': 'Abgesagt.',
  '{name} has been told.': '{name} weiß Bescheid.',
  'The guests have been told.': 'Die Gäste wissen Bescheid.',
  'Book another time': 'Eine andere Zeit buchen',
  'This meeting can’t be cancelled here any more.': 'Dieser Termin kann hier nicht mehr abgesagt werden.',
  'It was cancelled or moved already, or is over.': 'Er wurde schon abgesagt, verschoben, oder ist vorbei.',
  'Booking by Dispatch': 'Buchung mit Dispatch',
  'Source code': 'Quellcode',
  'A Dispatch server answers here.': 'Hier antwortet ein Dispatch-Server.',
}

/** The language a browser asks for, of those the page has: 'de' or 'en'. */
export function languageOf(accept = '') {
  for (const part of String(accept).split(',')) {
    const tag = part.split(';')[0].trim().toLowerCase()
    if (tag.startsWith('de')) return 'de'
    if (tag.startsWith('en')) return 'en'
  }
  return 'en'
}

export type Words = (key: string, vars?: Record<string, string | number>) => string

const words: (lang: string) => Words = (lang): Words => (key, vars = {}) => ((lang === 'de' && GERMAN[key]) || key).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''))
const query = (fields: Record<string, string | number | null | undefined>) => {
  const q = new URLSearchParams((Object.entries(fields).filter(([, v]) => v != null && v !== '') as [string, string][]))
  return q.size ? `?${q}` : ''
}

/** Every time zone the system knows, to change the page's to. */
const ZONES = (() => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return ['UTC']
  }
})()
export const zoneOr = (zone: string, fallback: string) => (zone && (zone === 'UTC' || ZONES.includes(zone)) ? zone : fallback)

// Lucide's icons, drawn in the text's colour.
const icon = (d: string, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const GLOBE = icon('<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>', 16)
const CLOCK = icon('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>')
const CALENDAR = icon('<path d="M8 2v4M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>')
const CALENDAR_X = icon('<path d="M8 2v4M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18M10 14l4 4M14 14l-4 4"/>', 28)
const CHECK = icon('<path d="M20 6 9 17l-5-5"/>', 30)
const LEFT = icon('<path d="m15 18-6-6 6-6"/>')
const RIGHT = icon('<path d="m9 18 6-6-6-6"/>')
const DOWN = icon('<path d="m6 9 6 6 6-6"/>', 14)

const STYLE = `
.source-offer { position: fixed; bottom: 10px; right: 16px; font-size: 12px; color: var(--muted); }
:root {
  --bg: #f6f8fa; --raised: #ffffff; --line: #e2e7eb; --field: #d3dae0; --chip: #edf1f5;
  --fg: #192127; --muted: #525e66; --faint: #8a959c; --accent: #245acb; --accent-fg: #ffffff; --tint: #e8effc; --tint-line: #c9d6f2;
  --ok: #17733f; --ok-tint: #e3f4ea; --danger: #b42318; --danger-fg: #ffffff; --danger-tint: #fdecea;
  --shadow: 0 24px 64px rgba(25, 33, 39, 0.10), 0 2px 8px rgba(25, 33, 39, 0.05);
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0e1215; --raised: #192025; --line: #283038; --field: #36404a; --chip: #232b32;
    --fg: #e6ebee; --muted: #a3aeb5; --faint: #6d7880; --accent: #8cadf8; --accent-fg: #0d1520; --tint: #1f2c45; --tint-line: #34497a;
    --ok: #6fd39a; --ok-tint: #173326; --danger: #ff9b8f; --danger-fg: #2a0c08; --danger-tint: #3a1d1a;
    --shadow: 0 24px 64px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.06);
    color-scheme: dark;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; padding: 48px 16px; background: var(--bg); color: var(--fg);
  font: 14px/1.5 'DM Sans Variable', 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  -webkit-font-smoothing: antialiased; display: flex; align-items: center; justify-content: center;
}
main { width: 100%; margin: 0 auto; border-radius: 16px; background: var(--raised); box-shadow: var(--shadow); overflow: hidden; }
h1, h2 { font-family: 'Manrope Variable', 'Manrope', 'DM Sans Variable', -apple-system, sans-serif; letter-spacing: -0.03em; }
h1 { margin: 0; font-size: 24px; font-weight: 800; line-height: 1.15; }
h2 { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.25; letter-spacing: -0.02em; }
p { margin: 0; color: var(--muted); }
a { color: var(--accent); }
.stamp { width: 44px; height: 44px; flex: none; }
.stamp svg { width: 100%; height: 100%; display: block; }
.label { font-size: 12px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.error { color: var(--danger); }

/* A link's page */
main.split { max-width: 1000px; display: grid; grid-template-columns: 300px minmax(0, 1fr) 210px; min-height: 560px; }
main.split.form { grid-template-columns: 300px minmax(0, 1fr); }
aside { padding: 32px; border-right: 1px solid var(--line); display: flex; flex-direction: column; gap: 20px; }
.who .label { text-transform: none; letter-spacing: 0; font-size: 13px; font-weight: 500; }
.who h1 { margin-top: 2px; }
.who p { margin-top: 8px; }
.field { display: flex; flex-direction: column; gap: 8px; }
.lengths { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); padding: 3px; background: var(--chip); border-radius: 10px; }
.lengths a { text-align: center; padding: 8px 4px; border-radius: 8px; color: var(--muted); font-weight: 500; text-decoration: none; }
.lengths a:hover { color: var(--fg); }
.lengths a.on { background: var(--raised); color: var(--fg); font-weight: 600; box-shadow: 0 1px 3px rgba(25, 33, 39, 0.14); }
.line { display: flex; gap: 10px; align-items: center; }
.line svg { flex: none; color: var(--accent); }
form.zone { position: relative; display: flex; align-items: center; gap: 8px; padding: 0 10px; border: 1px solid var(--line); border-radius: 10px; color: var(--muted); }
form.zone:focus-within { border-color: var(--accent); }
form.zone select { flex: 1; min-width: 0; appearance: none; -webkit-appearance: none; border: 0; background: none; padding: 9px 0; font: inherit; color: var(--fg); outline: none; cursor: pointer; }
form.zone .now { font-variant-numeric: tabular-nums; }
form.zone noscript button { margin: 6px 0; }
aside footer { margin-top: auto; padding-top: 16px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
.month { padding: 32px 28px; display: flex; flex-direction: column; gap: 16px; }
.month header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.month nav { display: flex; gap: 6px; }
.month nav a, .month nav span { width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; border-radius: 50%; }
.month nav a { background: var(--chip); color: var(--fg); }
.month nav a:hover { background: var(--tint); color: var(--accent); }
.month nav span { color: var(--line); }
.days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; text-align: center; }
.days .weekday { font-size: 11px; font-weight: 600; color: var(--muted); letter-spacing: 0.06em; text-transform: uppercase; padding-bottom: 4px; }
.days .day { height: 44px; display: flex; align-items: center; justify-content: center; border-radius: 50%; font-variant-numeric: tabular-nums; color: var(--faint); }
.days a.chip { background: var(--tint); color: var(--accent); font-weight: 700; text-decoration: none; }
.days a.chip:hover { box-shadow: inset 0 0 0 2px var(--accent); }
.days a.chip.on { background: var(--accent); color: var(--accent-fg); }
.key { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.key::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
.slots { padding: 32px 24px 32px 0; display: flex; flex-direction: column; gap: 12px; }
.slots h2 { font-size: 15px; letter-spacing: -0.01em; }
.times { display: flex; flex-direction: column; gap: 8px; }
.times .chip {
  padding: 10px 0; text-align: center; border: 1px solid var(--tint-line); border-radius: 10px; color: var(--accent);
  font-weight: 600; text-decoration: none; font-variant-numeric: tabular-nums;
}
.times .chip:hover { background: var(--accent); border-color: var(--accent); color: var(--accent-fg); }
.notice { padding: 10px 12px; border-radius: 10px; background: var(--danger-tint); color: var(--danger); }
.back { display: inline-flex; align-items: center; gap: 4px; font-weight: 600; font-size: 13px; text-decoration: none; }
.picked { display: flex; flex-direction: column; gap: 14px; padding: 18px; border-radius: 12px; background: var(--bg); }
.picked .line { align-items: flex-start; }
.picked strong { display: block; }
.picked span { color: var(--muted); font-variant-numeric: tabular-nums; }
form.book { padding: 32px 40px; display: flex; flex-direction: column; gap: 18px; }
form.book .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
form.book label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 600; }
form.book label small { font-size: 13px; font-weight: 400; color: var(--muted); margin-top: -4px; }
form.book label .error { font-weight: 400; }
input, textarea, select { font: inherit; color: var(--fg); }
form.book input, form.book textarea { font-weight: 400; font-size: 14px; padding: 10px 12px; border: 1px solid var(--field); border-radius: 10px; background: var(--raised); }
form.book input:focus, form.book textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--tint); }
form.book input[aria-invalid] { border-color: var(--danger); box-shadow: 0 0 0 1px var(--danger); }
textarea { min-height: 96px; resize: vertical; }
.send { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; margin-top: 4px; }
button {
  font: inherit; font-weight: 700; padding: 12px 24px; border: 0; border-radius: 10px; cursor: pointer;
  background: var(--accent); color: var(--accent-fg);
}
button.quiet { background: var(--chip); color: var(--fg); font-weight: 600; padding: 6px 12px; }
button.danger { background: var(--danger); color: var(--danger-fg); }

/* The pages of one thing done or refused */
main.small { max-width: 400px; padding: 36px 32px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; }
.badge { width: 64px; height: 64px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.badge.ok { background: var(--ok-tint); color: var(--ok); }
.badge.danger { background: var(--danger-tint); color: var(--danger); }
.small h1 { margin-top: 4px; }
.small .picked { width: 100%; text-align: left; gap: 2px; padding: 14px 16px; }
.small form { width: 100%; margin-top: 4px; }
.small form button { width: 100%; }
.small p { font-size: 14px; }
.small p strong { color: var(--fg); font-weight: 600; }

/* Narrower: the times go under the month; on a phone everything stacks. */
@media (max-width: 960px) {
  main.split { grid-template-columns: 280px minmax(0, 1fr); }
  .slots { grid-column: 2; padding: 0 28px 32px; }
  .times { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); }
}
@media (max-width: 700px) {
  body { padding: 12px; align-items: flex-start; }
  main.split, main.split.form { grid-template-columns: minmax(0, 1fr); min-height: 0; }
  aside { border-right: 0; border-bottom: 1px solid var(--line); padding: 24px 20px; gap: 16px; }
  aside .stamp { display: none; }
  aside footer { display: none; }
  .month { padding: 20px 16px 8px; }
  .days { gap: 4px; }
  .days .day { height: 40px; }
  .slots { grid-column: auto; padding: 8px 20px 24px; }
  .times { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .times .chip { padding: 12px 0; }
  form.book { padding: 24px 20px; }
  form.book .pair { grid-template-columns: minmax(0, 1fr); }
  .send button { width: 100%; }
  main.small { padding: 28px 20px; margin-top: 24px; }
}
`

/**
 * Puts the browser's time zone into the address of a link's page that asked for none, and changes the zone as soon as
 * another is picked. Only a page opened without a zone asks, never one a form was sent to.
 */
export const ZONE_SCRIPT = `(() => {
  const here = new URL(location.href)
  if (document.querySelector('main[data-zone="ask"]') && !here.searchParams.get('tz')) {
    try { here.searchParams.set('tz', Intl.DateTimeFormat().resolvedOptions().timeZone); location.replace(here.href) } catch {}
  }
  for (const select of document.querySelectorAll('select[data-submit]')) select.addEventListener('change', () => select.form.submit())
})()
`

const shell = (lang: string, title: string, body: string, { kind = 'split', zone = null }: { kind?: string; zone?: 'ask' | 'pick' | null } = {}) =>
  `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
  `<meta name="robots" content="noindex"><title>${escape(title)}</title><style>${STYLE}</style>${zone ? '<script src="/book/zone.js" defer></script>' : ''}` +
  `<body><main class="${kind}"${zone === 'ask' ? ' data-zone="ask"' : ''}>${body}</main><a class="source-offer" href="/source">${words(lang)('Source code')}</a></body></html>`

/**
 * A small page's top: the stamp, or a round badge with an icon, the title and a line.
 */
const head = (title: string, line: string, badge: { kind: string; icon: string } | null = null) =>
  `${badge ? `<div class="badge ${badge.kind}">${badge.icon}</div>` : `<div class="stamp">${STAMP}</div>`}<h1>${escape(title)}</h1>${line ? `<p>${escape(line)}</p>` : ''}`

const fmt = (lang: string, zone: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(lang === 'de' ? 'de-CH' : 'en-GB', { timeZone: zone, ...options })
const dayOf = (iso: string, zone: string) => fmt('en', zone, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)).split('/').reverse().join('-')
const timeText = (lang: string, zone: string, iso: string) => fmt(lang, zone, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
const lengthText = (t: Words, n: number) => (n % 60 ? t('{n} minutes', { n }) : n === 60 ? t('1 hour') : t('{n} hours', { n: n / 60 }))
const dateText = (lang: string, zone: string, iso: string) => fmt(lang, zone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))
const noon = (day: string) => new Date(`${day}T12:00:00Z`)

/**
 * A meeting's time as the page says it: Thursday, 29 October 2026, 14:30–15:30.
 */
export const whenText = (lang: string, zone: string, start: string, end: string) => `${dateText(lang, zone, start)}, ${timeText(lang, zone, start)}–${timeText(lang, zone, end)}`

/**
 * The picked time as a block: its day, its hours, and what else is worth saying under it.
 */
const pickedBlock = (lang: string, zone: string, start: string, end: string, lines: string[] = []) =>
  `<div class="picked"><div class="line">${CALENDAR}<div><strong>${escape(dateText(lang, zone, start))}</strong><span>${escape(`${timeText(lang, zone, start)}–${timeText(lang, zone, end)}`)}</span></div></div>${lines.join('')}</div>`

/**
 * The days of `month` ('YYYY-MM') as a calendar from Monday: blanks before the 1st, then each day, a link if it has free times.
 */
function monthGrid(lang: string, month: string, free: Set<string>, picked: string | null, link: (day: string) => string) {
  const [y, m] = month.split('-').map(Number)
  const lead = (noon(`${month}-01`).getUTCDay() + 6) % 7
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const weekday = fmt(lang, 'UTC', { weekday: 'short' })
  const full = fmt(lang, 'UTC', { weekday: 'long', day: 'numeric', month: 'long' })
  // 5 January 2026 was a Monday.
  let cells = [0, 1, 2, 3, 4, 5, 6].map((i) => `<span class="weekday">${escape(weekday.format(new Date(Date.UTC(2026, 0, 5 + i, 12))).replace(/\.$/, ''))}</span>`).join('')
  cells += '<span></span>'.repeat(lead)
  for (let d = 1; d <= count; d++) {
    const day = `${month}-${String(d).padStart(2, '0')}`
    cells += free.has(day)
      ? `<a class="day chip${day === picked ? ' on' : ''}" href="${escape(link(day))}" aria-label="${escape(full.format(noon(day)))}"${day === picked ? ' aria-current="date"' : ''}>${d}</a>`
      : `<span class="day">${d}</span>`
  }
  return `<div class="days">${cells}</div>`
}

export type Form = { name?: string; address?: string; guests?: string[]; note?: string; start?: string; length?: string; tz?: string }
export type About = NonNullable<ReturnType<typeof import('./booking.ts').about>>

/**
 * The page of an open link: the lengths, a month with the days that have free times, the times of the day picked, and,
 * once a time is picked, the form to book it. `month` ('YYYY-MM') is the month shown, of those with free times: the
 * picked day's, else the first. `error` says why the last booking was refused: 'taken', 'later', 'form' or 'address',
 * for `unreached`, which no mail reaches.
 */
export function linkPage({ lang, id, about, tz, length, day, month, start, times, error, unreached, form = ({} as Form), askZone = false, now = Date.now() }: { lang: string; id: string; about: About; tz: string; length: number; day: string; month: string; start: string | null; times: { start: string; end: string }[]; error?: string; unreached?: string; form?: Form; askZone?: boolean; now?: number }) {
  const t = words(lang)
  const title = about.name ? t('Book time with {name}', { name: about.name }) : t('Book time')
  const page = `/book/${encodeURIComponent(id)}`
  const here = (fields: Record<string, string | number | null | undefined>) => `${page}${query({ tz, length, ...fields })}`
  const days = [...new Set(times.map((x) => dayOf(x.start, tz)))].sort()
  const picked = days.includes(day) ? day : null
  const months = [...new Set(days.map((d) => d.slice(0, 7)))]
  const shown = months.includes(month) ? month : (picked?.slice(0, 7) ?? months[0])
  const zoneKind = (askZone ? 'ask' : 'pick' as 'ask' | 'pick')
  const who =
    `<div class="who">${about.name ? `<div class="label">${t('Book time with')}</div><h1>${escape(about.name)}</h1>` : `<h1>${t('Book time')}</h1>`}` +
    `${about.line ? `<p>${escape(about.line)}</p>` : ''}</div>`
  const footer = `<footer>${t('Booking by Dispatch')}</footer>`

  const chosen = start && times.find((x) => x.start === start)
  if (chosen) {
    const back = here({ day: dayOf(chosen.start, tz) })
    const named = about.name ? `<small>${escape(t('Only {name} reads it.', { name: about.name }))}</small>` : ''
    const addressError = error === 'address'
    return shell(
      lang,
      title,
      `<aside><a class="back" href="${escape(back)}">${LEFT}${t('Back')}</a>${who}` +
        pickedBlock(lang, tz, chosen.start, chosen.end, [
          `<div class="line">${CLOCK}<span>${escape(lengthText(t, length))}</span></div>`,
          `<div class="line">${GLOBE}<span>${escape(tz.replace(/_/g, ' '))}</span></div>`,
        ]) +
        `${footer}</aside>` +
        `<form class="book" method="post" action="${page}">` +
        `<h2>${t('Your details')}</h2>` +
        (error === 'form' ? `<p class="notice">${t('Please give your name and an email address, and at most two guests.')}</p>` : '') +
        `<input type="hidden" name="start" value="${escape(chosen.start)}"><input type="hidden" name="length" value="${escape(length)}"><input type="hidden" name="tz" value="${escape(tz)}">` +
        `<div class="pair"><label>${t('Your name')}<input name="name" required maxlength="60" autocomplete="name" value="${escape(form.name)}"></label>` +
        `<label>${t('Your email')}<input name="address" type="email" required maxlength="254" autocomplete="email" value="${escape(form.address ?? about.to)}"${addressError ? ' aria-invalid="true" aria-describedby="unreached"' : ''}>` +
        (addressError ? `<span class="error" id="unreached">${t('No mail reaches {address}.', { address: escape(unreached) })} ${t('Is it spelt right?')}</span>` : '') +
        `</label></div>` +
        `<label>${t('Guests (optional)')}<small>${t('Up to two, who get the invitation too.')}</small><span class="pair"><input name="guests" type="email" maxlength="254" value="${escape(form.guests?.[0])}"><input name="guests" type="email" maxlength="254" value="${escape(form.guests?.[1])}"></span></label>` +
        `<label>${t('A note (optional)')}${named}<textarea name="note" maxlength="1000">${escape(form.note)}</textarea></label>` +
        `<div class="send"><button type="submit">${t('Book')}</button><p>${t('The invitation comes by email.')}</p></div></form>`,
      { kind: 'split form', zone: zoneKind },
    )
  }

  let aside = `<aside><div class="stamp">${STAMP}</div>${who}`
  if (about.lengths.length > 1)
    aside += `<div class="field"><div class="label">${t('How long')}</div><nav class="lengths">${about.lengths.map((n) => `<a class="${n === length ? 'on' : ''}" href="${escape(here({ length: n, day: picked, month: shown }))}"${n === length ? ' aria-current="true"' : ''}>${escape(lengthText(t, n))}</a>`).join('')}</nav></div>`
  else aside += `<div class="line">${CLOCK}<span>${escape(lengthText(t, length))}</span></div>`
  aside +=
    `<div class="field"><div class="label">${t('Time zone')}</div><form class="zone" method="get" action="${page}">${GLOBE}` +
    `<input type="hidden" name="length" value="${escape(length)}"><select name="tz" data-submit aria-label="${t('Time zone')}">` +
    ZONES.map((z) => `<option value="${escape(z)}"${z === tz ? ' selected' : ''}>${escape(z.replace(/_/g, ' '))}</option>`).join('') +
    `</select><span class="now">${escape(timeText(lang, tz, new Date(now).toISOString()))}</span>${DOWN}<noscript><button class="quiet" type="submit">${t('Change')}</button></noscript></form></div>`
  aside += `${footer}</aside>`

  let middle = '<section class="month">'
  if (error === 'taken') middle += `<p class="notice">${t('That time was just taken.')} ${t('Pick another.')}</p>`
  if (error === 'later') middle += `<p class="notice">${t('Try again later.')}</p>`
  if (!days.length) return shell(lang, title, `${aside}${middle}<p>${t('No times are free in the weeks ahead.')}</p></section>`, { kind: 'split form', zone: zoneKind })

  const at = months.indexOf(shown)
  const step = (to: string | undefined, label: string, arrow: string) => (to ? `<a href="${escape(here({ month: to }))}" aria-label="${t(label)}">${arrow}</a>` : `<span aria-hidden="true">${arrow}</span>`)
  middle +=
    `<header><h2>${escape(fmt(lang, 'UTC', { month: 'long', year: 'numeric' }).format(noon(`${shown}-01`)))}</h2>` +
    `<nav>${step(months[at - 1], 'Earlier month', LEFT)}${step(months[at + 1], 'Later month', RIGHT)}</nav></header>` +
    // To the times, which on a phone are under the month.
    monthGrid(lang, shown, new Set(days), picked, (d) => `${here({ day: d })}#times`) +
    `<p class="key">${t('Days with free times')}</p></section>`

  let slots = '<section class="slots" id="times">'
  if (picked) {
    slots += `<h2>${escape(fmt(lang, 'UTC', { weekday: 'long', day: 'numeric', month: 'long' }).format(noon(picked)))}</h2><div class="times">`
    for (const x of times.filter((x) => dayOf(x.start, tz) === picked)) slots += `<a class="chip" href="${escape(here({ day: picked, start: x.start }))}">${escape(timeText(lang, tz, x.start))}</a>`
    slots += '</div>'
  } else slots += `<p>${t('Pick a day.')}</p>`
  slots += '</section>'
  return shell(lang, title, aside + middle + slots, { zone: zoneKind })
}

/**
 * A booking made.
 */
export function bookedPage({ lang, tz, start, end, address, name }: { lang: string; tz: string; start: string; end: string; address: string; name?: string }) {
  const t = words(lang)
  return shell(
    lang,
    t('You’re booked.'),
    head(t('You’re booked.'), '', { kind: 'ok', icon: CHECK }) +
      `<div class="picked"><strong>${escape(dateText(lang, tz, start))}</strong><span>${escape(`${timeText(lang, tz, start)}–${timeText(lang, tz, end)} · ${tz.replace(/_/g, ' ')}`)}</span>` +
      `${name ? `<span>${escape(t('with {name}', { name }))}</span>` : ''}</div>` +
      `<p>${t('The invitation is on its way to {address}.', { address: `<strong>${escape(address)}</strong>` })}</p>`,
    { kind: 'small' },
  )
}

/**
 * A link that is closed, booked or run out: it says so, and nothing else, not even whose it was.
 */
export function closedPage({ lang }: { lang: string }) {
  const t = words(lang)
  return shell(lang, t('This link is closed.'), head(t('This link is closed.'), t('It can’t be booked any more.')), { kind: 'small' })
}

/**
 * What `GET /book` says, so the Mac can see a Dispatch server answers at the address given.
 */
export function homePage({ lang }: { lang: string }) {
  const t = words(lang)
  return shell(lang, 'Dispatch', head('Dispatch', t('A Dispatch server answers here.')), { kind: 'small' })
}

/**
 * Asks before cancelling: opening the link cancels nothing, as mail scanners open every link before anyone reads it.
 */
export function cancelPage({ lang, token, booking }: { lang: string; token?: string; booking: ReturnType<typeof import('./booking.ts').cancelling> }) {
  const t = words(lang)
  if (!booking || booking.gone)
    return shell(lang, t('This meeting can’t be cancelled here any more.'), head(t('This meeting can’t be cancelled here any more.'), t('It was cancelled or moved already, or is over.')), { kind: 'small' })
  return shell(
    lang,
    t('Cancel this meeting?'),
    head(t('Cancel this meeting?'), '', { kind: 'danger', icon: CALENDAR_X }) +
      `<div class="picked">${booking.title ? `<strong>${escape(booking.title)}</strong>` : ''}<span>${escape(whenText(lang, booking.zone, booking.start, booking.end))}</span></div>` +
      `<form method="post" action="/book/cancel/${encodeURIComponent((token as string))}"><button class="danger" type="submit">${t('Cancel meeting')}</button></form>` +
      `<p>${t('Everyone invited is told.')}</p>`,
    { kind: 'small' },
  )
}

export function cancelledPage({ lang, booking }: { lang: string; booking: NonNullable<ReturnType<typeof import('./booking.ts').cancelling>> }) {
  const t = words(lang)
  const told = booking.name ? t('{name} has been told.', { name: booking.name }) : t('The guests have been told.')
  return shell(
    lang,
    t('Cancelled.'),
    `${head(t('Cancelled.'), told, { kind: 'ok', icon: CHECK })}${booking.link ? `<p><a href="${escape(new URL(booking.link).pathname)}">${t('Book another time')}</a></p>` : ''}`,
    { kind: 'small' },
  )
}
