// Stills: the sheet ? shows with Calendar and Tasks turned off, what G C says then, and People's Saved list headed
// as the sidebar names it. Run with SHOTS=<folder>.
async ({ sleep, $, keydown, shot }) => {
  const seen = []
  const until = async (test, ms = 15000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end; ) await sleep(100)
    return test()
  }
  await until(() => $('.list-row'))
  keydown(document.body, ',', { metaKey: true })
  await until(() => $('.settings'))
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
  await until(() => $('.shortcuts'))
  await sleep(500)
  seen.push(`? sheet: ${[...document.querySelectorAll('.shortcuts h3')].map((h) => h.textContent).join(', ')}`)
  await shot('sheet-calendar-tasks-off')
  keydown(document.body, 'Escape')
  await sleep(500)
  keydown(document.body, 'g')
  keydown(document.body, 'p')
  await until(() => $('.contacts'))
  keydown(document.body, '3', { metaKey: true, shiftKey: true, code: 'Digit3' })
  await sleep(900)
  seen.push(`People ⇧⌘3: ${$('.section-head-heading')?.textContent}`)
  await shot('people-saved-heading')
  return seen
}
