// Search as you'd say it, with AI off: ? and words become a search in Dispatch's own words, and a search finds events
// as well as mail, shown above it; a click opens one in the calendar.
async ({ sleep, $, say, press, keydown, typeIn, setValue, click }) => {
  const seen = []
  const search = () => $('form.search input')
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(' | ') || 'none'
  const events = () => [...document.querySelectorAll('section.found[aria-label="Events"] .found-row-what')].map((e) => e.textContent).join(' | ') || 'none'
  const submit = () => press('↵', () => search().form.requestSubmit())
  const until = async (test, timeout = 8000) => {
    for (const end = Date.now() + timeout; Date.now() < end && !test(); ) await sleep(100)
  }
  // The calendars are fetched once the app has started.
  await sleep(2500)

  async function ask(text, label) {
    await press('/', () => keydown(document.body, '/'))
    setValue(search(), '')
    await typeIn(search(), text, 55)
    await sleep(400)
    await submit()
    await until(() => !search()?.value.startsWith('?'))
    await sleep(1600)
    seen.push(`${label}: "${text}" → ${search().value}; focused: ${document.activeElement === search()}; list open: ${search().getAttribute("aria-expanded")}; mail: ${subjects()}; events: ${events()}`)
  }

  await say('? and words become a search, with AI off too', 1800)
  await ask('? unread from Jonas with attachments', 'mail')
  await say('The search it becomes shows, to change', 2200)

  await say('German works as well', 400)
  await ask('? Rechnungen mit Anhang von gestern', 'German')
  await sleep(800)

  await say('A search finds events too, above the mail', 400)
  await ask('? meetings with Lena', 'events')
  await sleep(1200)

  await say('…with times as you’d say them', 400)
  await ask('? dentist tomorrow', 'tomorrow')
  await sleep(600)
  await say('A click opens it in the calendar', 600)
  await click($('section.found[aria-label="Events"] .found-row'))
  await until(() => document.querySelector('.calendar') && document.querySelector('[aria-label="Event"]'))
  await sleep(2200)
  seen.push(`opened: ${document.querySelector('[aria-label="Event"]')?.textContent.slice(0, 120) ?? 'nothing'}`)
  await say('', 600)
  return seen
}
