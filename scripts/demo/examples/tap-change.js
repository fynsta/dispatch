// TAP's notice of a schedule change lists the previous itinerary above the new one: the card shows the new times with the
// e-ticket's struck through beside them, the e-ticket's card what changed since, and the flight's event both mails.
async ({ sleep, $, press, keydown, click, row, button, pointAt, shot }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const text = (el) => el?.innerText.replace(/\s+/g, ' ').trim() ?? 'none'

  try {
    await until(() => row(/has changed/) && row(/09DEC2026/))
    await click(row(/has changed/))
    await until(() => $('.flight-stubs') && /TP 832/.test(text($('.flight-stubs'))))
    await sleep(800)
    seen.push(`change mail: ${text($('.flight-stubs'))}`)
    await shot('tap-change-card')

    await press('U', () => keydown(document.body, 'u'))
    await until(() => row(/09DEC2026/))
    await click(row(/09DEC2026/))
    await until(() => $('.flight-stubs') && /Changed since/i.test(text($('.flight-stubs'))))
    await sleep(800)
    seen.push(`e-ticket: ${text($('.flight-stubs'))}`)
    await shot('tap-ticket-card')

    await press('U', () => keydown(document.body, 'u'))
    await until(() => row(/has changed/))
    await click(row(/has changed/))
    await until(() => button(/Show in calendar/))
    await click(button(/Show in calendar/))
    const event = () => document.querySelector('[title^="Flight to Lisbon"]')
    await until(event)
    await click(event())
    await until(() => $('.event-detail') && $('.event-detail').querySelectorAll('.mail-card').length === 2)
    await pointAt(null)
    await sleep(800)
    seen.push(`event: ${[...$('.event-detail').querySelectorAll('.mail-card')].map(text).join(' / ')}`)
    await shot('tap-event')
  } catch (e) {
    seen.push(`failed: ${e.message}`, `rows: ${[...document.querySelectorAll('.list-row')].map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 60)).join(' / ')}`)
    await shot('failed')
  }
  return seen
}
