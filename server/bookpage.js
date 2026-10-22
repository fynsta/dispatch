import { STAMP } from './notice.js'

/*
 * The booking page a Dispatch server shows people booking time with the user (see booking.js and AVAILABILITY.md). Made
 * here whole, with no font or script from elsewhere: links and forms do it all, and the one script, the server's own
 * (`ZONE_SCRIPT`), only puts the browser's time zone into the address. In Dispatch's colours, light or dark as the browser
 * is, in English or German as the browser asks.
 */

const GERMAN = {
  'Book time': 'Termin buchen',
  'Book time with {name}': 'Termin mit {name} buchen',
  'Pick a time': 'Zeit wählen',
  '{n} minutes': '{n} Minuten',
  '1 hour': '1 Stunde',
  '{n} hours': '{n} Stunden',
  'Times are in {zone}.': 'Zeiten in {zone}.',
  Change: 'Ändern',
  'No times are free in the weeks ahead.': 'In den nächsten Wochen ist keine Zeit frei.',
  'Pick a day.': 'Wähle einen Tag.',
  'Your name': 'Dein Name',
  'Your email': 'Deine E-Mail',
  'Guests (optional)': 'Gäste (optional)',
  'A note (optional)': 'Eine Notiz (optional)',
  Book: 'Buchen',
  Back: 'Zurück',
  'You’re booked.': 'Du bist gebucht.',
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
  'Cancelled.': 'Abgesagt.',
  '{name} has been told.': '{name} weiß Bescheid.',
  'The guests have been told.': 'Die Gäste wissen Bescheid.',
  'Book another time': 'Eine andere Zeit buchen',
  'This meeting can’t be cancelled here any more.': 'Dieser Termin kann hier nicht mehr abgesagt werden.',
  'It was cancelled or moved already, or is over.': 'Er wurde schon abgesagt, verschoben, oder ist vorbei.',
  'Booking by Dispatch': 'Buchung mit Dispatch',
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

const words = (lang) => (key, vars = {}) => ((lang === 'de' && GERMAN[key]) || key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '')
const escape = (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const query = (fields) => {
  const q = new URLSearchParams(Object.entries(fields).filter(([, v]) => v != null && v !== ''))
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
export const zoneOr = (zone, fallback) => (zone && (zone === 'UTC' || ZONES.includes(zone)) ? zone : fallback)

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
  margin: 0; min-height: 100vh; padding: 48px 16px; background: var(--bg); color: var(--fg);
  font: 14px/1.5 'DM Sans Variable', 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  -webkit-font-smoothing: antialiased;
}
main { width: 100%; max-width: 640px; margin: 0 auto; padding: 32px; border-radius: 14px; background: var(--raised); box-shadow: var(--shadow); }
main.small { max-width: 440px; text-align: center; }
header { display: flex; gap: 16px; align-items: center; margin-bottom: 24px; }
.small header { flex-direction: column; gap: 12px; }
.stamp { width: 40px; height: 40px; flex: none; }
.stamp svg { width: 100%; height: 100%; display: block; }
h1 { margin: 0; font: 700 22px/1.2 'Manrope Variable', 'Manrope', 'DM Sans Variable', -apple-system, sans-serif; letter-spacing: -0.03em; }
h2 { margin: 24px 0 8px; font-size: 13px; font-weight: 600; color: var(--muted); }
p { margin: 4px 0 0; color: var(--muted); }
a { color: var(--accent); }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip {
  display: inline-block; padding: 7px 12px; border-radius: 8px; background: var(--chip); color: var(--fg);
  text-decoration: none; font-variant-numeric: tabular-nums; border: 1px solid transparent;
}
.chip:hover { border-color: var(--accent); }
.chip.on { background: var(--accent); color: var(--accent-fg); }
.days { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 8px; }
.days .chip { text-align: center; }
.days .chip small { display: block; font-size: 11px; opacity: 0.75; }
.times { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 8px; }
.times .chip { text-align: center; }
.zone { display: flex; gap: 8px; align-items: center; margin-top: 20px; color: var(--muted); font-size: 13px; flex-wrap: wrap; }
select, input, textarea {
  font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px;
}
select { max-width: 260px; }
form.book { display: grid; gap: 12px; margin-top: 8px; }
label { display: grid; gap: 4px; font-size: 13px; color: var(--muted); }
textarea { min-height: 72px; resize: vertical; }
button {
  font: inherit; font-weight: 600; padding: 9px 16px; border: 0; border-radius: 8px; cursor: pointer;
  background: var(--accent); color: var(--accent-fg); justify-self: start;
}
button.quiet { background: var(--chip); color: var(--fg); }
.small button { justify-self: center; margin-top: 20px; }
.picked { padding: 12px 14px; border-radius: 8px; background: var(--chip); font-weight: 600; }
.error { color: var(--danger); margin: 12px 0 0; }
.guests { display: grid; gap: 6px; }
footer { margin-top: 28px; padding-top: 14px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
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

const shell = (lang, title, body, { small = false, zone = null } = {}) =>
  `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
  `<meta name="robots" content="noindex"><title>${escape(title)}</title><style>${STYLE}</style>${zone ? '<script src="/book/zone.js" defer></script>' : ''}` +
  `<body><main class="${small ? 'small' : ''}"${zone === 'ask' ? ' data-zone="ask"' : ''}>${body}</main></body></html>`

const head = (title, line) => `<header><div class="stamp">${STAMP}</div><div><h1>${escape(title)}</h1>${line ? `<p>${escape(line)}</p>` : ''}</div></header>`

const fmt = (lang, zone, options) => new Intl.DateTimeFormat(lang === 'de' ? 'de-CH' : 'en-GB', { timeZone: zone, ...options })
const dayOf = (iso, zone) => fmt('en', zone, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)).split('/').reverse().join('-')
const timeText = (lang, zone, iso) => fmt(lang, zone, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
const lengthText = (t, n) => (n % 60 ? t('{n} minutes', { n }) : n === 60 ? t('1 hour') : t('{n} hours', { n: n / 60 }))

/** A meeting's time as the page says it: Thursday, 29 October 2026, 14:30–15:30. */
export const whenText = (lang, zone, start, end) =>
  `${fmt(lang, zone, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(start))}, ${timeText(lang, zone, start)}–${timeText(lang, zone, end)}`

/**
 * The page of an open link: the lengths, the days with free times, the times of the day picked, and, once a time is picked,
 * the form to book it. `error` says why the last booking was refused: 'taken', 'later', 'form' or 'address', for `unreached`, which no mail reaches.
 */
export function linkPage({ lang, id, about, tz, length, day, start, times, error, unreached, form = {}, askZone = false }) {
  const t = words(lang)
  const title = about.name ? t('Book time with {name}', { name: about.name }) : t('Book time')
  const here = (fields) => `/book/${encodeURIComponent(id)}${query({ tz, length, ...fields })}`
  const days = [...new Set(times.map((x) => dayOf(x.start, tz)))]
  const picked = days.includes(day) ? day : null
  let body = head(title, about.line)

  if (error === 'taken') body += `<p class="error">${t('That time was just taken.')} ${t('Pick another.')}</p>`
  if (error === 'later') body += `<p class="error">${t('Try again later.')}</p>`

  const chosen = start && times.find((x) => x.start === start)
  if (chosen) {
    body += `<h2>${escape(lengthText(t, length))}</h2><div class="picked">${escape(whenText(lang, tz, chosen.start, chosen.end))}</div>`
    if (error === 'form') body += `<p class="error">${t('Please give your name and an email address, and at most two guests.')}</p>`
    if (error === 'address') body += `<p class="error">${t('No mail reaches {address}.', { address: escape(unreached) })} ${t('Is it spelt right?')}</p>`
    body +=
      `<form class="book" method="post" action="/book/${encodeURIComponent(id)}">` +
      `<input type="hidden" name="start" value="${escape(chosen.start)}"><input type="hidden" name="length" value="${escape(length)}"><input type="hidden" name="tz" value="${escape(tz)}">` +
      `<label>${t('Your name')}<input name="name" required maxlength="60" autocomplete="name" value="${escape(form.name)}"></label>` +
      `<label>${t('Your email')}<input name="address" type="email" required maxlength="254" autocomplete="email" value="${escape(form.address ?? about.to)}"></label>` +
      `<label>${t('Guests (optional)')}<span class="guests"><input name="guests" type="email" maxlength="254" value="${escape(form.guests?.[0])}"><input name="guests" type="email" maxlength="254" value="${escape(form.guests?.[1])}"></span></label>` +
      `<label>${t('A note (optional)')}<textarea name="note" maxlength="1000">${escape(form.note)}</textarea></label>` +
      `<button type="submit">${t('Book')}</button></form>` +
      `<p><a href="${escape(here({ day: dayOf(chosen.start, tz) }))}">${t('Back')}</a></p>`
    return shell(lang, title, body, { zone: askZone ? 'ask' : 'pick' })
  }

  if (about.lengths.length > 1)
    body += `<div class="chips">${about.lengths.map((n) => `<a class="chip${n === length ? ' on' : ''}" href="${escape(`/book/${encodeURIComponent(id)}${query({ tz, length: n, day: picked })}`)}">${escape(lengthText(t, n))}</a>`).join('')}</div>`
  else body += `<h2>${escape(lengthText(t, length))}</h2>`

  if (!days.length) body += `<p>${t('No times are free in the weeks ahead.')}</p>`
  else {
    body += `<h2>${t('Pick a time')}</h2><div class="days">`
    for (const d of days) {
      const noon = `${d}T12:00:00Z`
      const week = fmt(lang, 'UTC', { weekday: 'short' }).format(new Date(noon))
      const date = fmt(lang, 'UTC', { day: 'numeric', month: 'short' }).format(new Date(noon))
      body += `<a class="chip${d === picked ? ' on' : ''}" href="${escape(here({ day: d }))}"><small>${escape(week)}</small>${escape(date)}</a>`
    }
    body += '</div>'
    if (picked) {
      body += `<h2>${escape(fmt(lang, 'UTC', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${picked}T12:00:00Z`)))}</h2><div class="times">`
      for (const x of times.filter((x) => dayOf(x.start, tz) === picked)) body += `<a class="chip" href="${escape(here({ day: picked, start: x.start }))}">${escape(timeText(lang, tz, x.start))}</a>`
      body += '</div>'
    } else body += `<p>${t('Pick a day.')}</p>`
  }

  body +=
    `<form class="zone" method="get" action="/book/${encodeURIComponent(id)}"><span>${t('Times are in {zone}.', { zone: escape(tz.replace(/_/g, ' ')) })}</span>` +
    `<input type="hidden" name="length" value="${escape(length)}"><select name="tz" data-submit aria-label="${t('Change')}">` +
    ZONES.map((z) => `<option${z === tz ? ' selected' : ''}>${escape(z)}</option>`).join('') +
    `</select><noscript><button class="quiet" type="submit">${t('Change')}</button></noscript></form>`
  body += `<footer>${t('Booking by Dispatch')}</footer>`
  return shell(lang, title, body, { zone: askZone ? 'ask' : 'pick' })
}

/** A booking made. */
export function bookedPage({ lang, tz, start, end, address }) {
  const t = words(lang)
  return shell(
    lang,
    t('You’re booked.'),
    `${head(t('You’re booked.'), '')}<div class="picked">${escape(whenText(lang, tz, start, end))}</div><p>${escape(t('The invitation is on its way to {address}.', { address }))}</p>`,
    { small: true },
  )
}

/** A link that is closed, booked or run out: it says so, and nothing else, not even whose it was. */
export function closedPage({ lang }) {
  const t = words(lang)
  return shell(lang, t('This link is closed.'), `${head(t('This link is closed.'), t('It can’t be booked any more.'))}`, { small: true })
}

/** What `GET /book` says, so the Mac can see a Dispatch server answers at the address given. */
export function homePage({ lang }) {
  const t = words(lang)
  return shell(lang, 'Dispatch', `${head('Dispatch', t('A Dispatch server answers here.'))}`, { small: true })
}

/** Asks before cancelling: opening the link cancels nothing, as mail scanners open every link before anyone reads it. */
export function cancelPage({ lang, token, booking }) {
  const t = words(lang)
  if (!booking || booking.gone)
    return shell(lang, t('This meeting can’t be cancelled here any more.'), head(t('This meeting can’t be cancelled here any more.'), t('It was cancelled or moved already, or is over.')), { small: true })
  return shell(
    lang,
    t('Cancel this meeting?'),
    `${head(t('Cancel this meeting?'), booking.title)}<div class="picked">${escape(whenText(lang, booking.zone, booking.start, booking.end))}</div>` +
      `<form method="post" action="/book/cancel/${encodeURIComponent(token)}"><button type="submit">${t('Cancel meeting')}</button></form>`,
    { small: true },
  )
}

export function cancelledPage({ lang, booking }) {
  const t = words(lang)
  const told = booking.name ? t('{name} has been told.', { name: booking.name }) : t('The guests have been told.')
  return shell(
    lang,
    t('Cancelled.'),
    `${head(t('Cancelled.'), told)}${booking.link ? `<p><a href="${escape(new URL(booking.link).pathname)}">${t('Book another time')}</a></p>` : ''}`,
    { small: true },
  )
}
