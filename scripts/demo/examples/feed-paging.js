// A feed with 68 unread posts, more than the list's first page of 50: reading them counts all 68 at the top, and J goes
// on past the fiftieth as the rest loads. Then ⌘K turns the feed round, oldest first; Settings → Feeds is a section of
// its own, and a right-click on a feed manages it.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, pointAt }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const position = () => $('.position')?.textContent ?? 'none'
  const heading = () => $('.reader h1')?.textContent?.trim() ?? 'none'
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const j = () => press('J', () => keydown(document.body, 'j'))

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('Unread'), 10000).catch(() => null)
  seen.push(`Unread in the sidebar: ${feedRow('Unread')?.querySelector('.count')?.textContent}`)
  await say('68 unread posts in a feed', 1600)
  await click(feedRow('Unread'))
  await until('the items', () => subjects().length >= 50, 10000).catch(() => null)
  seen.push(`rows loaded: ${subjects().length}, first ${subjects()[0]}`)
  await say('The list loads 50 at a time', 1400)
  await press('O', () => keydown(document.body, 'o'))
  await sleep(900)
  seen.push(`opened: ${heading()}, ${position()}`)
  await say('Reading, it counts all 68, not the 50 loaded', 2200)

  await say('J goes on through them…')
  for (let n = 2; n <= 47; n++) {
    await j()
    await sleep(120)
  }
  seen.push(`at ${position()}: ${heading()}`)
  await say('…and loads the rest before reaching the fiftieth', 1400)
  for (let n = 48; n <= 56; n++) {
    await j()
    await sleep(350)
  }
  seen.push(`past the first page: ${position()}: ${heading()}`)
  await say('Past it, without stopping', 1400)
  for (let n = 57; n <= 68; n++) {
    await j()
    await sleep(120)
  }
  await sleep(600)
  seen.push(`at the end: ${position()}: ${heading()}`)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)

  await say('⌘K turns the feed round, oldest first')
  await click(feedRow('Build Notes'))
  await sleep(1200)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await sleep(400)
  await typeIn($('.palette-input input'), 'oldest first', 60)
  await sleep(600)
  seen.push(`palette: ${[...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim()).join(', ')}`)
  await press('↵', () => keyHere('Enter'))
  await until('the first item', () => subjects()[0]?.startsWith('#1:'), 10000).catch(() => null)
  seen.push(`oldest first: ${subjects().slice(0, 3).join(' | ')}`)
  await say('To read a feed in the order it was written', 2000)

  await say('Settings → Feeds is a section of its own')
  await click([...document.querySelectorAll('nav[aria-label="Feeds"] .sidebar-foot .item')].find((b) => b.querySelector('.name')?.textContent === 'Feed settings'))
  await sleep(1200)
  seen.push(`settings: ${[...document.querySelectorAll('.settings-body .stacked > span, .settings-body .switch')].map((e) => e.textContent.trim()).join(' / ')}`)
  await pointAt([...document.querySelectorAll('.settings-body .stacked')].find((e) => e.textContent.startsWith('Clicking an item')))
  await say('A click on an item can open its page instead', 2200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(700)

  await say('A right-click on a feed manages it')
  const feed = feedRow('Build Notes')
  await pointAt(feed)
  const r = feed.getBoundingClientRect()
  feed.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + r.height / 2 }))
  await sleep(1800)
  seen.push(`menu: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent).join(', ')}`)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)
  return seen
}
