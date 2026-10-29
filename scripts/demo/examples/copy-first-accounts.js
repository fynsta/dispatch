// The copy first, the server behind (docs/COPY-FIRST.md), for accounts: removing one in Settings → Accounts takes it out
// of the sidebar at once, while its sync stops and its mail goes from this Mac behind.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const accounts = () => [...document.querySelectorAll('.sidebar .account-name, .sidebar .account .name, .sidebar [data-account] .name')].map((n) => n.textContent.trim())
  const sidebar = () => $('.sidebar')?.innerText.replace(/\s+/g, ' ').slice(0, 200)
  const wait = async (what, check, timeout = 20000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return
    throw new Error(`Waited in vain for ${what}`)
  }
  const button = (text, within = document) => [...within.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(text))

  await wait('the inbox', () => $('.list-row'))
  await sleep(1200)
  seen.push(`sidebar: ${sidebar()}`)

  await say('Two accounts; Settings → Accounts removes one')
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await wait('Settings', () => button('Accounts'))
  await click(button('Accounts'))
  await wait('the accounts', () => [...document.querySelectorAll('.account-row')].some((r) => r.textContent.includes('studio.test')))
  await sleep(800)
  await click([...document.querySelectorAll('.account-row')].find((r) => r.textContent.includes('studio.test')))
  await wait('its settings', () => button('Remove account'))
  await sleep(600)
  await click(button('Remove account'))
  await wait('the question', () => $('[role=alertdialog]'))
  await sleep(700)
  await say('Removed, it is gone at once')
  await click(button('Remove account', $('[role=alertdialog]')))
  await wait('it to go', () => ![...document.querySelectorAll('.account-row')].some((r) => r.textContent.includes('studio.test')), 5000)
  seen.push(`accounts left: ${[...document.querySelectorAll('.account-row')].map((r) => r.textContent.trim()).join(' | ')}`)
  await sleep(900)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1200)
  seen.push(`sidebar after: ${sidebar()}`)
  await say('…and its mail with it, once its connection has closed', 2400)
  await say('')
  return seen
}
