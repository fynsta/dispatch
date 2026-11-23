// Stills of how days and times read after they were made one rule, and of the event editor's All day switch.
//
//   SHOTS=<folder> scripts/demo/run.sh scripts/demo/examples/day-words-stills.js
async ({ sleep, until, $, keydown, palette, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)

  key('g'), key('c')
  await until('the calendar', () => $('.calendar'), 10000)
  await sleep(800)
  key('a')
  await until('the agenda', () => $('.agenda'), 10000)
  await sleep(500)
  seen.push(`agenda days: ${[...document.querySelectorAll('.agenda h3')].slice(0, 8).map((h) => h.textContent).join(' | ')}`)
  await shot('agenda')

  const row = $('.agenda-row')
  if (row) {
    row.click()
    await until('the event', () => $('.event-detail-time'), 10000).catch(() => null)
    await sleep(400)
    seen.push(`event: ${$('.event-detail-day')?.textContent} / ${$('.event-detail-time')?.textContent}`)
    await shot('event-detail')
  }

  key('Escape')
  await palette('New event')
  const line = await until('the event line', () => $('.quick-event input'), 10000)
  keydown(line, 'Tab')
  await until('the editor', () => $('.event-editor'), 10000).catch(() => null)
  await sleep(400)
  seen.push(`editor switch: ${$('.event-allday .switch')?.textContent}`)
  await shot('editor-all-day')
  key('Escape')

  key('g'), key('i')
  await until('the list', () => $('.list-row'), 10000)
  await sleep(500)
  seen.push(`list dates: ${[...document.querySelectorAll('.list-row .date')].slice(0, 8).map((d) => d.textContent).join(' | ')}`)
  await shot('inbox-dates')
  return seen
}
