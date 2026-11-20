// Renaming a calendar from its right-click menu in the sidebar; moving an event to another calendar from its right-click
// menu, and back by the calendar picked in the editor.
async ({ sleep, until, $, say, press, keydown, click, typeIn }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const rightClick = async (el) => {
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + 12 }))
    await until('the menu', () => $('.context-menu'), 10000).catch(() => null)
  }
  const menuItem = (name) => [...document.querySelectorAll('.context-menu button')].find((b) => b.textContent.trim() === name)
  const paletteItem = (name) => [...document.querySelectorAll('.palette-item')].find((i) => i.textContent.includes(name))
  const sidebarCalendars = () => [...document.querySelectorAll('nav[aria-label="Calendar"] button.item')].map((n) => n.textContent.trim()).filter(Boolean)
  const dentist = () => [...document.querySelectorAll('.week .event:not(.ghost)')].find((e) => /Dentist/.test(e.textContent))
  const dentistColor = () => dentist() && getComputedStyle(dentist()).getPropertyValue('--event').trim()

  await press('G C', () => (key('g'), key('c')))
  await until('the dentist', () => dentist(), 10000).catch(() => null)
  $('.week-grid').scrollTop = 13 * 64
  await sleep(600)
  seen.push(`calendars: ${sidebarCalendars().join(', ')}`)

  await say('Right-click a calendar to rename it')
  await rightClick([...document.querySelectorAll('nav[aria-label="Calendar"] button.item')].find((n) => n.textContent.includes('Personal')))
  seen.push(`calendar menu: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent.trim()).join(', ')}`)
  await sleep(1200)
  await click(menuItem('Rename…'))
  await until('the palette', () => $('.palette input'), 10000).catch(() => null)
  const field = $('.palette input')
  field.select()
  await typeIn(field, 'Family', 60)
  await sleep(600)
  await click(paletteItem('Family'))
  await until('the renamed calendar', () => sidebarCalendars().includes('Family'), 10000).catch(() => null)
  seen.push(`calendars after renaming: ${sidebarCalendars().join(', ')}`)
  await sleep(1500)

  await say('Right-click an event to move it to another calendar')
  const before = dentistColor()
  await rightClick(dentist())
  seen.push(`event menu: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent.trim()).join(', ')}`)
  await sleep(1200)
  await click(menuItem('Move to calendar…'))
  await until('the Work command', () => paletteItem('Work'), 10000).catch(() => null)
  seen.push(`move to: ${[...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim()).join(', ')}`)
  await sleep(1200)
  await click(paletteItem('Work'))
  await until('the new colour', () => dentist() && dentistColor() !== before, 15000).catch(() => null)
  seen.push(`dentist color: ${before} → ${dentistColor()}`)
  await say('It’s in Work now', 2200)

  await say('Or pick its calendar in the editor')
  await click(dentist())
  await sleep(400)
  await press('E', () => key('e'))
  await until('the editor', () => $('form[aria-label="Edit event"]'), 10000).catch(() => null)
  const pick = $('form[aria-label="Edit event"] select[aria-label="Calendar"]')
  seen.push(`editor calendars: ${[...pick.options].map((o) => o.textContent).join(', ')}; disabled: ${pick.disabled}`)
  const family = [...pick.options].find((o) => o.textContent === 'Family')
  pick.value = family.value
  pick.dispatchEvent(new Event('change', { bubbles: true }))
  await sleep(1200)
  await click([...document.querySelectorAll('.event-editor button')].find((b) => /Save/.test(b.textContent)))
  await until('the old colour', () => dentist() && dentistColor() === before, 15000).catch(() => null)
  seen.push(`dentist color after the editor: ${dentistColor()}`)
  await say('Back in Family', 2200)
  await say('')
  return seen
}
