// The copy first, the server behind (docs/COPY-FIRST.md): on Gmail, mail marked done leaves the inbox and its count at
// once, a folder shows as soon as it is made, and a name Gmail would refuse isn't taken as it is typed. Run with
// PROVIDERS=1, against the Gmail stand-in in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, keyHere, typeIn }) => {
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
  // The backend keeps real time while the page runs faster: wait for what it does by what shows.
  async function until(what, ready, ms = 10000) {
    for (const end = Date.now() + ms; !ready(); await sleep(50)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  seen.push(`inbox: ${subjects()}; unread ${unread()}`)
  await say('Mark the newest conversation done with E', 1800)
  const before = unread()
  const started = Date.now()
  await press('E', () => keydown(document.body, 'e'))
  await until('the count to drop', () => unread() !== before)
  seen.push(`done: count ${before} → ${unread()} after ${Date.now() - started} ms of the page's time; inbox: ${subjects()}`)
  await say('It leaves the inbox and its count at once; Gmail hears of it behind', 2600)

  const rows = () => [...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim()).join(' | ')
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
  await until('the folder', () => sidebarRow('Receipts 2026'))
  seen.push(`made: “${toast()}”; in the sidebar: ${Boolean(sidebarRow('Receipts 2026'))}`)
  await sleep(1500)
  return seen
}
