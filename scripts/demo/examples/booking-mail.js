// A flight Gmail put in the calendar says what its booking mail does, which Google keeps from other apps, and shows that
// mail; Edit makes it an event of one's own in its place, as Google lets no other app change Gmail's. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, typeIn, click, pointAt }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  const text = (selector) => $(selector)?.innerText.replace(/\s+/g, ' ').trim() ?? ''
  const doha = () => [...document.querySelectorAll('.week .event')].find((e) => /Doha/.test(e.querySelector('.event-title')?.textContent ?? ''))

  try {
    await press('G C', () => (key('g'), key('c')))
    await until('the flight', doha)
    await say('Gmail put this flight in the calendar, but Google tells other apps nothing more of it', 3000)
    await click(doha())
    await until('its booking', () => $('.event-detail .mail-card'), 30000)
    seen.push(`detail: ${text('.event-detail .description')} | mail: ${text('.event-detail .mail-card')}`)
    await pointAt($('.event-detail .description'))
    await say('Dispatch says what its booking mail does…', 2600)
    await pointAt($('.event-detail .mail-card'))
    await say('…and shows that mail', 1800)
    await pointAt(null)

    await say('Google lets no app change what Gmail made', 2400)
    await press('E', () => key('e'))
    await until('the editor', () => $('.event-editor'))
    seen.push(`editor: ${text('.event-editor-kind')} | ${text('.event-editor-replacing')} | notes: ${$('.event-editor textarea[aria-label="Notes"]')?.value.replace(/\n/g, ' / ')}`)
    await pointAt($('.event-editor-replacing'))
    await say('Edit makes it an event of your own in its place, its details kept', 3000)
    const title = $('.event-title-input')
    await typeIn(title, ', window seat', 60)
    await click([...document.querySelectorAll('.event-editor button')].find((b) => /Save/.test(b.textContent)))
    await until('the own event', () => doha() && /window seat/.test(doha().textContent), 30000)
    await sleep(1500)
    await until('Gmail’s gone', () => [...document.querySelectorAll('.week .event')].filter((e) => /Doha/.test(e.textContent)).length === 1, 30000)
    await click(doha())
    await until('its detail', () => /window seat/.test(text('.event-detail h2')))
    await until('its mail', () => $('.event-detail .mail-card'), 30000)
    seen.push(`after: ${text('.event-detail h2')} | ${text('.event-detail .description')} | mail: ${text('.event-detail .mail-card')}`)
    await pointAt($('.event-detail .mail-card'))
    await say('Yours now, renamed, with everything the booking said and its mail', 3000)
    await click($('.event-detail .mail-card'))
    await until('the mail', () => /HBRWDK/.test(text('.reader')))
    seen.push(`opened: ${text('.reader h1')}`)
    await pointAt(null)
    await sleep(2000)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `detail: ${text('.event-detail').slice(0, 300)}`)
  }
  return seen
}
