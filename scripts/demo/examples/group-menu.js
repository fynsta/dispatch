// A group's menu: a right-click on it in People's sidebar, or its … in the head, opens a menu at it, as Google keeps
// groups. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, typeIn, click, pointAt }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const navItem = (name) => [...document.querySelectorAll('nav[aria-label="People"] button')].find((b) => b.textContent.startsWith(name))
  const items = () => [...document.querySelectorAll('.context-menu:not(.leaving) [role=menuitem]')]
  const item = (name) => items().find((b) => b.firstChild?.textContent === name)
  const menu = () => items().map((b) => b.textContent).join(' | ')
  const key = (label, k = label.toLowerCase(), init = {}) => press(label, () => keydown(document.body, k, init))
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await key('G')
  await key('P')
  await until('the groups in the sidebar', () => navItem('Board'))
  await sleep(1200)

  await say('A right-click on a group opens its menu', 2000)
  const board = navItem('Board')
  const box = board.getBoundingClientRect()
  await pointAt(board)
  board.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 60, clientY: box.top + box.height / 2 }))
  await until('the menu', () => items().length)
  await sleep(1400)
  seen.push(`sidebar menu: ${menu()}; palette open: ${Boolean($('.palette'))}`)
  await click(item('Add people…'))
  await until('the people to add', () => document.querySelector('.palette input[placeholder^="Add people to Board"]'))
  await typeIn(document.querySelector('.palette input'), 'mara')
  await sleep(500)
  await press('↵', () => keydown(document.querySelector('.palette input'), 'Enter'))
  await until('Mara in Board', () => navItem('Board')?.textContent.endsWith('4'), 20000)
  await sleep(1200)
  seen.push(`after adding: ${navItem('Board')?.textContent}`)

  await say('Shown alone, its … opens the same menu, with its keys', 2200)
  await click(navItem('Board'))
  await until('the group alone', () => rows().length && document.querySelector('button[aria-label="More for Board"]'))
  await sleep(900)
  await click(document.querySelector('button[aria-label="More for Board"]'))
  await until('the menu', () => items().length)
  await sleep(2200)
  seen.push(`head menu: ${menu()}`)
  await press('esc', () => keydown(document.querySelector('.context-menu'), 'Escape'))
  await sleep(1000)
  seen.push(`closed: ${!items().length}`)
  return seen
}
