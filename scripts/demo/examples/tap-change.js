// TAP's notice of a schedule change lists the previous itinerary above the new one: the card shows the new times with the
// e-ticket's struck through beside them, the e-ticket's card what changed since, and the flight's event both mails.
async ({ sleep, until, $, press, keydown, click, row, button, pointAt, shot }) => {
  const seen = []
  const text = (el) => el?.innerText.replace(/\s+/g, ' ').trim() ?? 'none'

  try {
    await until('both mails', () => row(/has changed/) && row(/09DEC2026/))
    await click(row(/has changed/))
    await until('the flight card', () => $('.flight-stubs') && /TP 832/.test(text($('.flight-stubs'))))
    await sleep(800)
    seen.push(`change mail: ${text($('.flight-stubs'))}`)
    await shot('tap-change-card')

    await press('U', () => keydown(document.body, 'u'))
    await until('the e-ticket', () => row(/09DEC2026/))
    await click(row(/09DEC2026/))
    await until('what changed', () => $('.flight-stubs') && /Changed since/i.test(text($('.flight-stubs'))))
    await sleep(800)
    seen.push(`e-ticket: ${text($('.flight-stubs'))}`)
    await shot('tap-ticket-card')

    await press('U', () => keydown(document.body, 'u'))
    await until('the change mail', () => row(/has changed/))
    await click(row(/has changed/))
    await until('Show in calendar', () => button(/Show in calendar/))
    await click(button(/Show in calendar/))
    const event = () => document.querySelector('[title^="Flight to Lisbon"]')
    await until('the flight’s event', event)
    await click(event())
    await until('both mails on the event', () => $('.event-detail') && $('.event-detail').querySelectorAll('.mail-card').length === 2)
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
