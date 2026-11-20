// A feed read oldest first: at its last item, the feed is fetched again, and what came joins the end of the list while
// the item stays open, for J to go on to.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .sidebar-list .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const position = () => $('.position')?.textContent ?? 'none'
  const heading = () => $('.reader h1')?.textContent?.trim() ?? 'none'
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const j = () => press('J', () => keydown(document.body, 'j'))

  const rail = () => [...document.querySelectorAll('.section-rail button')].find((b) => b.textContent.startsWith('Feeds'))
  await until('the rail', () => rail(), 10000).catch(() => null)
  await click(rail())
  await until('the feed', () => feedRow('Unread'), 10000).catch(() => null)
  await click(feedRow('Unread'))
  await until('the items', () => subjects().length >= 3, 10000).catch(() => null)
  seen.push(`unread, oldest first: ${subjects().join(' | ')}`)
  await say('Unread feeds, oldest first', 1600)
  await press('O', () => keydown(document.body, 'o'))
  await sleep(900)
  seen.push(`opened: ${heading()}, ${position()}`)
  await j()
  await sleep(700)
  await j()
  await sleep(900)
  seen.push(`at the end: ${heading()}, ${position()}`)
  await say('The last one, until the feed brings more', 1800)

  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await sleep(400)
  await typeIn($('.palette-input input'), 'refresh', 60)
  await sleep(500)
  await press('↵', () => keyHere('Enter'))
  await until('the count', () => position().endsWith('of 5'), 15000).catch(() => null)
  seen.push(`fetched again: ${heading()}, ${position()}`)
  await say('What came joins the end, and this stays open', 2200)

  await j()
  await sleep(900)
  seen.push(`J: ${heading()}, ${position()}`)
  await j()
  await sleep(900)
  seen.push(`J: ${heading()}, ${position()}`)
  await say('J goes on to it', 1600)
  return seen
}
