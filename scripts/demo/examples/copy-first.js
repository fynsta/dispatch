async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, paletteItems }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const sidebarRow = (name) => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const unread = () => sidebarRow('Inbox')?.querySelector('.count')?.textContent ?? '0'
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join('; ')
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const enter = () => press('↵', () => keyHere('Enter'))
  async function command(name) {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn(input(), name, 60)
    await sleep(300)
    await enter()
  }

  seen.push(`inbox: ${subjects()}; unread ${unread()}`)
  await say('Mark the newest conversation done with E', 1800)
  const before = unread()
  const started = Date.now()
  await press('E', () => keydown(document.body, 'e'))
  await until('the count to drop', () => unread() !== before, 10000)
  seen.push(`done: count ${before} → ${unread()} after ${Date.now() - started} ms of the page's time; inbox: ${subjects()}`)
  await say('It leaves the inbox and its count at once; Gmail hears of it behind', 2600)

  const rows = () => paletteItems().join(' | ')
  await say('⌘K → New folder, with two spaces in its name')
  await command('New folder')
  await typeIn(input(), 'Receipts  2026', 80)
  await sleep(600)
  seen.push(`typed two spaces: ${rows()}`)
  await say('Gmail would refuse it, so the name isn’t taken: ↵ does nothing', 2400)
  await enter()
  await sleep(600)
  seen.push(`after ↵: palette open ${Boolean(input())}; in the sidebar: ${Boolean(sidebarRow('Receipts  2026'))}`)

  await say('With one space, it shows at once')
  input().select()
  await typeIn(input(), 'Receipts 2026', 80)
  await sleep(600)
  seen.push(`typed one space: ${rows()}`)
  await enter()
  await until('the folder', () => sidebarRow('Receipts 2026'), 10000)
  seen.push(`made: “${toast()}”; in the sidebar: ${Boolean(sidebarRow('Receipts 2026'))}`)
  await sleep(1500)
  return seen
}
