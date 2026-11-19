// Stills of Settings' panes of sources and of Booking: Calendars, Tasks and People, each a card of SourceRows, and
// Booking's hours and days off picked with the app's TimePicker and DatePicker. Run with SHOTS=<folder>.
async ({ sleep, $, keydown, click, typeIn, button, servers, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.innerText.replace(/\s+/g, ' ').trim())
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  key(',', { metaKey: true })
  await until('Settings', () => $('#settings-calendars'))
  for (const [id, rows] of [
    ['calendars', '.calendars .source-row'],
    ['tasks', '.task-lists .source-row'],
    ['address-books', '.address-books .source-row, .address-books .connection-offer'],
  ]) {
    await click($(`#settings-${id}`))
    await until(id, () => $(rows))
    await sleep(800)
    seen.push(`${id}: ${texts(rows).join(' | ')}`)
    await shot(`settings-${id}`)
  }

  await click($('#settings-server'))
  await sleep(600)
  const [address, token] = document.querySelectorAll('.server-settings input')
  await typeIn(address, servers.dispatch.url, 0)
  await typeIn(token, servers.dispatch.token, 0)
  await click(button(/Link this (Mac|computer)/))
  await until('the booking section', () => $('#settings-booking'))
  await click($('#settings-booking'))
  await until('the hours', () => $('.booking-range .time-picker-value'))
  $('.booking-day').scrollIntoView({ block: 'start' })
  await sleep(600)
  seen.push(`hours: ${[...document.querySelectorAll('.booking-range .time-picker-value')].map((i) => i.value).join(' ')}`)
  await shot('booking-hours')
  $('.booking-range .time-picker-value').focus()
  await sleep(600)
  await shot('booking-hours-picking')
  keydown($('.booking-range .time-picker-value'), 'Escape')
  $('.booking-day-off-add').scrollIntoView({ block: 'center' })
  await click($('.booking-day-off-add .date-picker-value'))
  await sleep(600)
  seen.push(`day off: ${$('.booking-day-off-add .date-picker-value').textContent}`)
  await shot('booking-days-off')
  return seen
}
