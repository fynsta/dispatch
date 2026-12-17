async ({ sleep, until, $, say, press, keydown, click, row, button, dragFile }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const events = () => [...document.querySelectorAll('.week .event:not(.ghost)')].map((e) => e.textContent.trim().split('\n')[0])
  const has = (name) => events().some((e) => e.includes(name))
  const paletteItem = (name) => [...document.querySelectorAll('.palette-item')].find((i) => i.textContent.includes(name))
  const said = (re) => [...document.querySelectorAll('[role=status], .notice, .toast')].map((n) => n.textContent).find((t) => re.test(t))
  const card = () => $('.note.invite')?.textContent ?? 'no card'

  await click(row(/Winter Jazz Night/))
  await until('the event card', () => $('.note.invite'))
  await sleep(1200)
  seen.push(`card before: ${card()}`)
  await say('A ticket’s event can be added from its card')
  await click(button(/^Add to calendar$/))
  await until('the card to show it is added', () => !button(/^Add to calendar$/), 20000).catch(() => null)
  seen.push(`card after: ${card()}`)
  await sleep(1500)

  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => has('Design review'))
  $('.week-grid').scrollTop = 13 * 64
  await sleep(800)
  await say('Drop an .ics file on the window to import its events…', 300)
  await dragFile('scripts/demo/examples/ics-import.ics', [$('.sidebar'), $('.week-grid')])
  await until('the calendar picker', () => paletteItem('Personal'))
  seen.push(`picker: ${$('.palette input')?.placeholder}: ${[...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim()).join(', ')}`)
  await say('…into the calendar you pick', 1000)
  await click(paletteItem('Personal'))
  await until('the imported events', () => has('Choir rehearsal') && has('Sectionals'), 20000).catch(() => null)
  seen.push(`notice: ${said(/Added/) ?? 'none'}`)
  seen.push(`week: ${events().join(', ')}`)
  await sleep(2000)

  await say('Dropped again, nothing is added twice', 300)
  await dragFile('scripts/demo/examples/ics-import.ics', [$('.sidebar'), $('.week-grid')])
  await until('the calendar picker', () => paletteItem('Personal'))
  await sleep(600)
  await click(paletteItem('Personal'))
  await until('the notice', () => said(/already has/), 20000).catch(() => null)
  seen.push(`again: ${said(/already has/) ?? 'none'}`)
  seen.push(`week again: ${events().join(', ')}`)
  await sleep(2000)
  await say('')
  return seen
}
