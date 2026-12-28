async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, field, top, compose, click, button }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const box = (el) => {
    const { top, bottom } = el.getBoundingClientRect()
    return `${Math.round(top)}–${Math.round(bottom)}`
  }

  await say('Near the bottom of the list, . opens the menu above its row')
  const selected = () => $('.list-row[data-selected]')
  await until('a row near the bottom', () => {
    if (selected()?.getBoundingClientRect().bottom > innerHeight - 120) return true
    key('j')
    return false
  })
  await sleep(600)
  await press('.', () => key('.'))
  const menu = await until('the menu', () => $('.context-menu'))
  await sleep(400)
  seen.push(`row at ${box(selected())}, its menu at ${box(menu)}, of ${innerHeight}`)
  await say('Near the bottom of the list, . opens the menu above its row', 3000)
  await press('Esc', () => keyHere('Escape'))
  await say('')

  await compose()
  await typeIn(field('To'), 'anna@northwind.test')
  keyHere('Enter')
  await typeIn(field('Subject'), 'Slides')
  await typeIn(top(), 'Hi Anna,\n\nthe slides are attached.\n', 30)
  await say('⌘↵ asks about the missing attachment')
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  seen.push(`asked: ${(await until('the question', () => $('.ask'))).getAttribute('aria-label')}`)
  await say('⌘↵ asks about the missing attachment', 2500)
  await say('⇧⌘↵ then asks for a time, rather than sending')
  await press('⇧⌘↵', () => keyHere('Enter', { metaKey: true, shiftKey: true }))
  const time = await until('the time picker', () => $('input[placeholder^="Send later"]'))
  seen.push(`picking a time: ${time.placeholder}`)
  await say('⇧⌘↵ then asks for a time, rather than sending', 2500)
  await say('')
  await press('Esc', () => keyHere('Escape'))
  await sleep(400)
  await press('Esc', () => keyHere('Escape'))
  await until('the composer gone', () => !$('.composer'))

  await press('G C', () => (key('g'), key('c')))
  await until('the calendars', () => $('.calendar') && /Mila/.test($('nav.sidebar')?.textContent))
  await sleep(800)
  await press('C', () => key('c'))
  const line = await until('the new event line', () => $('input[aria-label="New event"]'))
  await typeIn(line, 'Offsite tomorrow all day', 40)
  await sleep(500)
  await press('Tab', () => keydown(line, 'Tab'))
  await until('the event editor', () => $('.event-editor'))
  await say('An all-day event has four times to remind at')
  const add = () => button(/Add a reminder|Add another/)
  for (let i = 0; i < 4 && add(); i++) {
    await click(add())
    await sleep(350)
  }
  seen.push(`reminders: ${[...document.querySelectorAll('.event-reminder select')].map((s) => s.selectedOptions[0].textContent.trim()).join(', ')}; more can be added: ${Boolean(add())}`)
  await sleep(2000)
  await say('')
  return seen
}
