// Today among the feeds' own views, and Mark all read from the right-click menu of a folder of feeds, of Today and of the
// rest, or from ⌘K for what shows; Z marks them unread again. The seed's feeds are served on this Mac by feeds.mjs.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, rightClick, menu, menuItem, paletteItems }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const tree = () =>
    [...document.querySelectorAll('nav[aria-label="Feeds"] .sidebar-list .item')]
      .map((b) => `${b.querySelector('.name').textContent}${b.querySelector('.count') ? ` ${b.querySelector('.count').textContent}` : ''}`)
      .join(' | ')
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')
  /** Right-clicks `el` and picks `choice` from its menu. */
  async function menu(el, choice, name) {
    await rightClick(el)
    await sleep(900)
    seen.push(`menu on ${name}: ${menu().join(', ')}`)
    await click(menuItem(choice))
  }

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feeds', () => feedRow('Six Colors'), 10000).catch(() => null)
  seen.push(`feeds: ${tree()}`)
  await say('Today lists what the feeds brought today')
  await click(feedRow('Today'))
  await sleep(1500)
  seen.push(`in Today: ${subjects()}`)

  await say('A right-click on a folder marks all of it read')
  await menu(feedRow('Tech'), 'Mark all read', 'Tech')
  await sleep(1500)
  seen.push(`after Tech: ${toast()}; ${tree()}`)
  await say('Z takes it back')
  await press('Z', () => keydown(document.body, 'z'))
  await sleep(1500)
  seen.push(`after Z: ${toast()}; ${tree()}`)

  await say('So does Today’s, and every feed’s')
  await menu(feedRow('Today'), 'Mark all read', 'Today')
  await sleep(1500)
  seen.push(`after Today: ${toast()}; ${tree()}`)

  await say('⌘K marks all read in what shows')
  await click(feedRow('All feeds'))
  await sleep(1200)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await sleep(600)
  await typeIn($('.palette-input input'), 'mark all read', 60)
  await sleep(800)
  seen.push(`palette: ${paletteItems().slice(0, 3).join(', ')}`)
  await press('↵', () => keyHere('Enter'))
  await sleep(1500)
  seen.push(`after ⌘K: ${toast()}; ${tree()}`)
  await say('', 600)
  return seen
}
