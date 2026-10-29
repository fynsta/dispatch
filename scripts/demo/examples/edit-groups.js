// Changing contact groups: Add Name to group… on a person, a new group from ⌘K, and taking a member out of one in People's
// Groups, as Google keeps them. Run with PROVIDERS=1; the seed is contact-groups'.
async ({ sleep, $, say, press, keydown, typeIn, click }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const row = (name, after) => {
    const all = [...document.querySelectorAll('.list-row.contact')]
    const from = after ? all.findIndex((r) => r.querySelector('strong')?.textContent === after) : -1
    return all.slice(from + 1).find((r) => r.querySelector('strong')?.textContent === name)
  }
  const item = (name) => [...document.querySelectorAll('.context-menu button')].find((b) => b.textContent === name)
  const toast = () => $('.toast')?.textContent
  const key = (label, k = label.toLowerCase(), init = {}) => press(label, () => keydown(document.body, k, init))
  const menuOn = async (el) => {
    const box = el.getBoundingClientRect()
    await click(el)
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 120, clientY: box.top + box.height / 2 }))
    await sleep(700)
  }
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await key('G')
  await key('P')
  await until('People', () => rows().length > 0)
  await click([...document.querySelectorAll('.contacts-head .segmented button')].find((b) => b.textContent === 'Groups'))
  await until('the groups', () => document.querySelector('.group-head'))
  await sleep(1200)
  seen.push(`groups: ${rows().join(' | ')}`)

  await say('A right-click on someone puts them in a group', 2000)
  await menuOn(row('Mara Klein'))
  await click(item('Add Mara Klein to group…'))
  await until('the groups to pick', () => document.querySelector('.palette input'))
  await sleep(600)
  await typeIn(document.querySelector('.palette input'), 'board')
  await sleep(500)
  await press('↵', () => keydown(document.querySelector('.palette input'), 'Enter'))
  await until('Mara in Board', () => row('Mara Klein', 'Board') && rows().indexOf('Mara Klein') < rows().indexOf('Book club'), 20000)
  await sleep(1400)
  seen.push(`after adding: ${rows().join(' | ')} / ${toast()}`)

  await say('Or takes them out of one', 1800)
  await menuOn(row('Jonas Weber', 'Board'))
  await click(item('Remove Jonas Weber from Board'))
  await until('Jonas out of Board', () => rows().slice(0, rows().indexOf('Book club')).every((n) => n !== 'Jonas Weber'), 20000)
  await sleep(1400)
  seen.push(`after removing: ${rows().join(' | ')} / ${toast()}`)

  await say('⌘K → New group makes one', 1800)
  await key('⌘K', 'k', { metaKey: true })
  await until('the palette', () => document.querySelector('.palette input'))
  await typeIn(document.querySelector('.palette input'), 'new group')
  await sleep(500)
  await press('↵', () => keydown(document.querySelector('.palette input'), 'Enter'))
  await until('the name field', () => document.querySelector('.palette input[placeholder^="Name of the new group"]'))
  await typeIn(document.querySelector('.palette input'), 'Hiking')
  await sleep(500)
  await press('↵', () => keydown(document.querySelector('.palette input'), 'Enter'))
  await until('it made', () => toast()?.includes('Hiking'))
  await sleep(1200)
  seen.push(`made: ${toast()}`)
  await menuOn(row('Tom Berger'))
  await click(item('Add Tom Berger to group…'))
  await until('the groups to pick', () => document.querySelector('.palette input'))
  await typeIn(document.querySelector('.palette input'), 'hik')
  await sleep(500)
  await press('↵', () => keydown(document.querySelector('.palette input'), 'Enter'))
  await until('Hiking listed', () => rows().includes('Hiking'), 20000)
  await sleep(1600)
  seen.push(`at the end: ${rows().join(' | ')}`)
  await say('Kept in Google, where your phone sees them too', 2000)
  return seen
}
