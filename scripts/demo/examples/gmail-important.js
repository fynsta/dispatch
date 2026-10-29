// Gmail's Important is among the folders with a role, after Starred, not among the labels, and can't be renamed or deleted.
// Run with PROVIDERS=1, against the Gmail stand-in in scripts/demo/providers/.
async ({ sleep, $, say, click, pointAt, row }) => {
  const seen = []
  const names = () => [...document.querySelectorAll('.sidebar-account .item .name')].map((n) => n.textContent)
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')
  const sidebarRow = (name) => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const menu = () => [...document.querySelectorAll('.context-menu:not(.leaving) [role=menuitem], .context-menu:not(.leaving) button')].map((b) => b.textContent.trim())
  async function until(what, ready, ms = 10000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  async function rightClick(el) {
    await pointAt(el)
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + r.height / 2 }))
    await sleep(600)
  }

  await until('the inbox', () => row(/Q3 numbers/) && sidebarRow('Important'))
  seen.push(`sidebar: ${names().join(', ')}`)
  await say('Gmail’s Important sits with the folders Gmail keeps itself, after Starred', 2500)
  await pointAt(sidebarRow('Important'))
  await sleep(800)
  await click(sidebarRow('Important'))
  await until('Important', () => row(/Contract draft/) && !row(/This week/))
  await sleep(1000)
  seen.push(`Important: ${subjects()}`)
  await say('It holds what Gmail sorts as important', 2000)
  await rightClick(sidebarRow('Important'))
  seen.push(`Important's menu: ${menu().join(', ') || 'nothing'}`)
  await say('It can’t be renamed, moved or deleted', 2200)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await sleep(500)
  await rightClick(sidebarRow('Work'))
  seen.push(`Work's menu: ${menu().join(', ')}`)
  await say('A label of your own still can', 2200)
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await pointAt(null)
  await say('')
  return seen
}
