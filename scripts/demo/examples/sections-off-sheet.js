// Stills: the sheet ? shows with Calendar and Tasks turned off, what G C says then, and People's Saved list headed
// as the sidebar names it. Run with SHOTS=<folder>.
async ({ sleep, until, $, keydown, shot }) => {
  const seen = []
  await until('the list', () => $('.list-row'), 15000).catch(() => null)
  keydown(document.body, ',', { metaKey: true })
  await until('Settings', () => $('.settings'), 15000).catch(() => null)
  ;[...document.querySelectorAll('.settings-sections [role=tab]')].find((b) => b.textContent.trim() === 'Sections').click()
  await sleep(500)
  for (const name of ['Calendar', 'Tasks']) [...document.querySelectorAll('.settings-body label')].find((l) => l.textContent.trim() === name)?.querySelector('input')?.click()
  await sleep(500)
  keydown(document.body, 'Escape')
  await sleep(700)
  keydown(document.body, 'g')
  keydown(document.body, 'c')
  await sleep(500)
  seen.push(`G C: ${$('.toast')?.textContent}`)
  await shot('calendar-off-notice')
  keydown(document.body, '?', { shiftKey: true })
  await until('the shortcuts', () => $('.shortcuts'), 15000).catch(() => null)
  await sleep(500)
  seen.push(`? sheet: ${[...document.querySelectorAll('.shortcuts h3')].map((h) => h.textContent).join(', ')}`)
  await shot('sheet-calendar-tasks-off')
  keydown(document.body, 'Escape')
  await sleep(500)
  keydown(document.body, 'g')
  keydown(document.body, 'p')
  await until('People', () => $('.contacts'), 15000).catch(() => null)
  keydown(document.body, '3', { metaKey: true, shiftKey: true, code: 'Digit3' })
  await sleep(900)
  seen.push(`People ⇧⌘3: ${$('.section-head-heading')?.textContent}`)
  await shot('people-saved-heading')
  return seen
}
