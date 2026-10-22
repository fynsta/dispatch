// The folder colors show as dots, and Delete folder asks in a dialog of its own, where ↵ keeps the folder.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const items = () => [...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim())
  const dots = () => document.querySelectorAll('.palette-item > .dot').length
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const folderNames = () => [...document.querySelectorAll('.sidebar .item .name')].map((n) => n.textContent).join(', ')
  const enter = () => press('↵', () => keyHere('Enter'))
  async function command(name) {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn(input(), name, 60)
    await sleep(300)
    await enter()
  }

  await say('Folder colors, and deleting a folder', 1800)
  await command('New folder')
  await typeIn(input(), 'Clients', 80)
  await enter()
  await sleep(1400)

  await say('⌘K → Folder color → Clients')
  await command('Folder color')
  await sleep(500)
  await click([...document.querySelectorAll('.palette-item')].find((i) => /Clients/.test(i.textContent)))
  await sleep(900)
  seen.push(`colors: ${items().join(', ')}; dots: ${dots()}`)
  await say('Each color shows as a dot', 2200)
  await click([...document.querySelectorAll('.palette-item')].find((i) => /Blue/.test(i.textContent)))
  await sleep(1200)

  await say('⌘K → Delete folder asks in a dialog')
  await command('Delete folder')
  await sleep(500)
  await click([...document.querySelectorAll('.palette-item')].find((i) => /Clients/.test(i.textContent)))
  await sleep(1000)
  seen.push(`dialog: ${$('[role=alertdialog]')?.getAttribute('aria-label')}; focus: ${document.activeElement?.textContent?.trim()}`)
  await say('Esc keeps the folder', 2000)
  await press('Esc', () => keyHere('Escape'))
  await sleep(600)
  seen.push(`after Esc: dialog ${$('[role=alertdialog]') ? 'open' : 'closed'}; folders: ${folderNames()}`)
  await command('Delete folder')
  await sleep(500)
  await click([...document.querySelectorAll('.palette-item')].find((i) => /Clients/.test(i.textContent)))
  await sleep(1000)
  await say('↵ deletes it')
  await press('↵', () => document.activeElement.click())
  await sleep(1400)
  seen.push(`after Delete: ${toast()}; folders: ${folderNames()}`)
  return seen
}
