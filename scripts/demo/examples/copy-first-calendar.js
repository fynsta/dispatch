// The copy first, the server behind (docs/COPY-FIRST.md), for calendars: with the CalDAV server away, an event dragged to
// another time moves at once and one deleted goes at once; Dispatch says the server can't be reached, keeps the changes,
// and makes them once it answers, mailing the guest that the meeting is off.
async ({ sleep, $, say, press, keydown, click, drag, network }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const titles = () => [...document.querySelectorAll('.week .event-title')].map((n) => n.textContent.trim()).join(', ')
  const eventNamed = (re) => [...document.querySelectorAll('.week .event')].find((e) => re.test(e.querySelector('.event-title')?.textContent ?? ''))
  const when = (re) => eventNamed(re)?.querySelector('.event-when')?.textContent ?? eventNamed(re)?.title.split('\n')[1]
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  // The backend keeps real time while the page runs faster: wait for what it does by what shows.
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => eventNamed(/Design review/))
  seen.push(`week: ${titles()}`)

  await say('The calendar’s server goes away', 1800)
  await network(false)

  await say('Dragged an hour later, the review moves at once')
  seen.push(`design review before: ${when(/Design review/)}`)
  await drag(eventNamed(/Design review/), 0, 64)
  await until('the review to move', () => /15:00|3:00/.test(when(/Design review/) ?? ''))
  seen.push(`design review after the drag: ${when(/Design review/)}`)
  await until('the notice', () => /can’t be reached/.test(toast()))
  seen.push(`notice: ${toast()}`)
  await say('Dispatch keeps it until the server answers', 2400)

  await say('# deletes the dentist, and it goes at once')
  await click(eventNamed(/Dentist/))
  await sleep(500)
  await press('#', () => key('#'))
  await until('the question', () => $('[role="alertdialog"]'))
  await sleep(900)
  await click([...document.querySelectorAll('[role="alertdialog"] button')].find((b) => /Delete/.test(b.textContent)))
  await until('the dentist to go', () => !eventNamed(/Dentist/))
  seen.push(`after deleting, still offline: ${titles()}`)
  await sleep(1200)

  await say('The server is back: what waited is done there', 2000)
  await network(true)
  // Tried again as the mail server answers, or at the next round of fetches, within a minute; the page's clock runs faster.
  await until('the server to have it', () => /is back/.test(toast()), 400000)
  seen.push(`notice: ${toast()}`)
  seen.push(`week: ${titles()}; design review ${when(/Design review/)}`)
  await say('…and Anna hears that the dentist appointment is off', 2600)
  await sleep(1500)
  return seen
}
