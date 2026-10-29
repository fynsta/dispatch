// Folders other users share: under Shared in the sidebar, another's inbox by whose it is; Done takes their mail to their
// Done folder, and a folder shared to be read only keeps its mail where it is.
async ({ sleep, $, say, press, keydown, click, pointAt }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const nav = () => [...document.querySelectorAll('nav .item')]
  const item = (name) => nav().find((b) => b.querySelector('.name')?.textContent === name)
  const toast = () => $('.toast')?.textContent
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => subjects().length >= 2)
  await until('the shared folders', () => item('support@test.local'))
  await sleep(1200)
  const names = [...document.querySelectorAll('nav .sidebar-heading, nav .item .name')].map((e) => e.textContent)
  seen.push(`sidebar: ${names.slice(names.indexOf('Shared')).join(' | ')}`)
  await say('Folders others share show under Shared', 2000)

  await click(item('support@test.local'))
  await until('their inbox', () => subjects().includes('Order 1182 arrived damaged'))
  await sleep(1200)
  seen.push(`support's inbox: ${subjects().join(' | ')}`)
  await say('Their inbox, by whose it is', 1600)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(500)
  const before = subjects()
  await press('E', () => keydown(document.body, 'e'))
  await until('it gone', () => subjects().length < 2)
  const done = before.find((s) => !subjects().includes(s))
  await sleep(1200)
  seen.push(`E took “${done}”, leaving: ${subjects().join(' | ')} / ${toast()}`)
  await say('Done puts it in their Done folder, not yours', 2000)
  await click(item('Archive'))
  await until('their Done', () => subjects().includes(done))
  await sleep(1400)
  seen.push(`their Archive: ${subjects().join(' | ')}`)

  await click(item('Refunds'))
  await until('Refunds', () => subjects().includes('Refund for order 1175'))
  await sleep(600)
  await pointAt(item('Refunds'))
  await sleep(1600)
  seen.push(`Refunds says: ${$('[role=tooltip]')?.textContent}`)
  await pointAt(null)
  await say('Shared to be read only', 1600)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(400)
  await press('E', () => keydown(document.body, 'e'))
  await until('the toast', () => toast()?.includes('may read'))
  await sleep(1800)
  seen.push(`E in Refunds: ${toast()} / ${subjects().join(' | ')}`)
  await say('Its mail stays where it is', 1800)
  return seen
}
