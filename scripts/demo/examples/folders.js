// Folders of your own: made from ⌘K and the sidebar's menu, made by V with a new name, renamed, moved into another,
// and deleted after asking in the palette, against Dovecot.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, reveal, pointAt, row }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const items = () => [...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim())
  const item = (re) => [...document.querySelectorAll('.palette-item')].find((i) => re.test(i.textContent))
  const sidebarRow = (name) => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const folders = () => [...document.querySelectorAll('.sidebar .item')].map((b) => `${'  '.repeat(Number(b.style.getPropertyValue('--depth') || 0))}${b.querySelector('.name').textContent}`).join(' | ')
  // Whether a row shows in the sidebar's scrolled list, not hidden below it.
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    const box = $('.sidebar-list').getBoundingClientRect()
    return r.top >= box.top && r.bottom <= box.bottom
  }
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const shown = () => $('.sidebar .item.on .name')?.textContent
  const enter = () => press('↵', () => keyHere('Enter'))
  /** Runs a ⌘K command by typing its name. */
  async function command(name) {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn(input(), name, 60)
    await sleep(300)
    await enter()
  }
  /** Right-clicks a sidebar row, with the pointer on it, and picks from its menu. */
  async function menu(name, choice) {
    const el = sidebarRow(name)
    await pointAt(el)
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + r.height / 2 }))
    await sleep(900)
    seen.push(`menu on ${name}: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent).join(', ')}`)
    await click([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent === choice))
  }

  await say('Folders of your own, made from Dispatch', 1800)
  await say('⌘K → New folder')
  await command('New folder')
  await say('Type its name', 600)
  await typeIn(input(), 'Clients', 80)
  await sleep(600)
  seen.push(`offered: ${items().join(', ')}`)
  await enter()
  await sleep(1400)
  seen.push(`after making Clients: ${toast()}; showing ${shown()}`)

  await say('A right-click on a folder makes one inside it, and more')
  await menu('Clients', 'New folder inside…')
  await typeIn(input(), 'Northwind', 80)
  await sleep(500)
  await enter()
  await sleep(1400)
  seen.push(`sidebar: ${folders()}`)

  await say('V makes a folder too: type a name no folder has')
  await click(sidebarRow('Inbox'))
  await sleep(1000)
  await click(row(/Contract draft/))
  await sleep(800)
  keydown(document.body, 'Escape')
  await sleep(400)
  await press('V', () => keydown(document.body, 'v'))
  await typeIn(input(), 'Legal', 90)
  await sleep(500)
  seen.push(`V offers: ${items().join(', ')}`)
  await enter()
  await sleep(900)
  // The sidebar is longer than the window now: Legal is below the fold until scrolled to.
  await reveal(sidebarRow('Legal'))
  await sleep(700)
  seen.push(`after V: ${toast()}; Legal ${visible(sidebarRow('Legal')) ? 'in view' : 'out of view'}`)

  await say('Rename it from its menu')
  await menu('Legal', 'Rename…')
  await sleep(300)
  await typeIn(input(), 'Legal and contracts', 60)
  await sleep(500)
  await enter()
  await sleep(1400)
  await reveal(sidebarRow('Legal and contracts'))
  seen.push(`after renaming: ${toast()}; ${visible(sidebarRow('Legal and contracts')) ? 'in view' : 'out of view'}`)

  await say('⌘K → Move folder nests it in another')
  await command('Move folder')
  await typeIn(input(), 'legal', 80)
  await sleep(400)
  await enter()
  await sleep(500)
  seen.push(`move to: ${items().join(', ')}`)
  await typeIn(input(), 'Clients', 80)
  await sleep(400)
  await click(item(/^Clients/))
  await sleep(1500)
  seen.push(`after moving: ${toast()}; sidebar: ${folders()}`)
  await click(sidebarRow('Legal and contracts'))
  await sleep(1400)
  seen.push(`in Legal and contracts: ${[...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')}`)

  await say('Deleting asks first, with what goes with it')
  await menu('Clients', 'Delete…')
  await sleep(1500)
  seen.push(`asks: ${items().join(' / ')}`)
  await say('Keep comes first, so ↵ alone deletes nothing', 1800)
  await enter()
  await sleep(800)
  seen.push(`after ↵: ${folders()}`)
  await say('Delete, then: ↓ ↵')
  await menu('Clients', 'Delete…')
  await sleep(1200)
  await press('↓', () => keyHere('ArrowDown'))
  await enter()
  await sleep(1800)
  seen.push(`after deleting: ${toast()}; sidebar: ${folders()}; showing ${shown()}`)
  await say('Inbox, Sent, Trash and the rest stay as they are', 2200)
  await say('')
  return seen
}
