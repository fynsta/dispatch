// Changing contact groups: Add to group… on a person, a new group from ⌘K, and taking a member out of a group shown from
// People's sidebar, as Google keeps them. Run with PROVIDERS=1; the seed is contact-groups'.
async ({ sleep, $, say, press, keydown, typeIn, click }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const row = (name) => [...document.querySelectorAll('.list-row.contact')].find((r) => r.querySelector('strong')?.textContent === name)
  const group = (name) => [...document.querySelectorAll('nav.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const groups = () => [...document.querySelectorAll('nav.sidebar .sidebar-account .item')].map((b) => b.textContent).join(' | ')
  const item = (name) => [...document.querySelectorAll('.context-menu button')].find((b) => b.textContent.startsWith(name))
  const toast = () => $('.toast')?.textContent
  const key = (label, k = label.toLowerCase(), init = {}) => press(label, () => keydown(document.body, k, init))
  const menuOn = async (el) => {
    const box = el.getBoundingClientRect()
    await click(el)
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 120, clientY: box.top + box.height / 2 }))
    await sleep(700)
  }
  const palette = async (text) => {
    await until('the palette', () => document.querySelector('.palette input'))
    await sleep(500)
    await typeIn(document.querySelector('.palette input'), text)
    await sleep(500)
    await press('↵', () => keydown(document.querySelector('.palette input'), 'Enter'))
  }
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await key('G')
  await key('P')
  await until('People', () => rows().length > 0 && group('Board'))
  await sleep(1200)
  seen.push(`groups: ${groups()}`)

  await say('A right-click on someone puts them in a group', 2000)
  await menuOn(row('Mara Klein'))
  await click(item('Add to group'))
  await palette('board')
  await until('Mara in Board', () => group('Board')?.textContent === 'Board4', 20000)
  await sleep(1400)
  seen.push(`after adding: ${groups()} / ${toast()}`)

  await say('Or takes them out of one', 1800)
  await click(group('Board'))
  await until('Board shown', () => rows().includes('Mara Klein'))
  await sleep(900)
  await menuOn(row('Jonas Weber'))
  await click(item('Remove from Board'))
  await until('Jonas out of Board', () => !rows().includes('Jonas Weber'), 20000)
  await sleep(1400)
  seen.push(`Board after removing: ${rows().join(' | ')} / ${toast()}`)

  await say('⌘K → New group makes one', 1800)
  await key('⌘K', 'k', { metaKey: true })
  await palette('new group')
  await until('the name field', () => document.querySelector('.palette input[placeholder^="Name of the new group"]'))
  await typeIn(document.querySelector('.palette input'), 'Hiking')
  await sleep(500)
  await press('↵', () => keydown(document.querySelector('.palette input'), 'Enter'))
  await until('it made', () => group('Hiking'), 20000)
  await sleep(1200)
  seen.push(`made: ${toast()}`)
  await press('⇧⌘1', () => keydown(document.body, '1', { metaKey: true, shiftKey: true, code: 'Digit1' }))
  await until('everyone', () => row('Tom Berger'))
  await menuOn(row('Tom Berger'))
  await click(item('Add to group'))
  await palette('hik')
  await until('Tom in Hiking', () => group('Hiking')?.textContent === 'Hiking1', 20000)
  await click(group('Hiking'))
  await until('Hiking shown', () => rows().includes('Tom Berger'))
  await sleep(1600)
  seen.push(`at the end: ${groups()}`)
  return seen
}
