// Folders of feeds, made and used from the sidebar as in NetNewsWire: a right-click on Feeds makes one, which stays empty
// until a feed goes in; a feed's menu moves it there, and dragging does too; a folder's menu renames and deletes it.
// The seed's feeds are served on this Mac by feeds.mjs.
async ({ sleep, until, $, say, press, keyHere, typeIn, click, pointAt }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const items = () => [...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim())
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const tree = () =>
    [...document.querySelectorAll('nav[aria-label="Feeds"] .sidebar-list .item')]
      .map((b) => `${'  '.repeat(Number(b.style.getPropertyValue('--depth') || 0))}${b.querySelector('.name').textContent}${b.querySelector('.count') ? ` ${b.querySelector('.count').textContent}` : ''}`)
      .join(' | ')
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const enter = () => press('↵', () => keyHere('Enter'))
  /** Right-clicks `el`, with the pointer on it, and picks `choice` from its menu. */
  async function menu(el, choice, name) {
    await pointAt(el)
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + r.height / 2 }))
    await sleep(900)
    seen.push(`menu on ${name}: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent).join(', ')}`)
    await click([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent === choice))
  }

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('Six Colors'), 10000).catch(() => null)
  seen.push(`feeds: ${tree()}`)
  await say('Feeds, in folders, as NetNewsWire keeps them', 1800)

  await say('A right-click on Feeds makes a folder')
  await menu($('nav[aria-label="Feeds"] .feed-tree'),'New folder…', 'Feeds')
  await typeIn(input(), 'Reading', 80)
  await sleep(500)
  await enter()
  await sleep(1300)
  seen.push(`after making Reading: ${toast()}; ${tree()}`)
  await say('It stays, empty, until a feed goes in', 1600)

  await say('A feed’s menu moves it into one')
  await menu(feedRow('The Kitchn'), 'Move to folder…', 'The Kitchn')
  await sleep(500)
  seen.push(`move to: ${items().join(', ')}`)
  await click([...document.querySelectorAll('.palette-item')].find((i) => /^Reading/.test(i.textContent)))
  await sleep(1400)
  seen.push(`after moving: ${toast()}; ${tree()}`)

  await say('Or drag it onto the folder')
  const moving = feedRow('Startup Digest Nord').parentElement
  const carried = new DataTransfer()
  const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: carried }))
  await pointAt(moving)
  fire(moving, 'dragstart')
  await pointAt(feedRow('Reading'))
  fire(feedRow('Reading'), 'dragover')
  await sleep(900)
  seen.push(`over Reading: ${feedRow('Reading').closest('.nav-folder').className}`)
  fire(feedRow('Reading'), 'drop')
  fire(moving, 'dragend')
  await sleep(1400)
  seen.push(`after dragging: ${toast()}; ${tree()}`)

  await say('Its chevron folds it away')
  await click(feedRow('Reading').closest('.nav-folder').querySelector('.fold'))
  await sleep(1000)
  seen.push(`folded: ${tree()}`)
  await click(feedRow('Reading'))
  await sleep(1500)
  seen.push(`in Reading: ${[...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')}`)

  await say('A folder’s menu renames it')
  await menu(feedRow('Reading'), 'Rename…', 'Reading')
  await sleep(300)
  await typeIn(input(), 'Later', 80)
  await sleep(500)
  await enter()
  await sleep(1400)
  seen.push(`after renaming: ${toast()}; ${tree()}; showing ${$('.sidebar .item.on .name')?.textContent}`)

  await say('Deleting it leaves its feeds, in no folder')
  await menu(feedRow('Later'), 'Delete folder', 'Later')
  await sleep(1500)
  seen.push(`after deleting: ${toast()}; ${tree()}`)
  await say('', 600)
  return seen
}
