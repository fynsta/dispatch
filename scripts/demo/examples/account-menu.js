async ({ sleep, until, $, say, press, keydown, click, rightClick, menu, menuItem }) => {
  const seen = []
  const heads = () => [...document.querySelectorAll('.nav-group:not(.sidebar-together):not(.sidebar-favorites) .nav-group-head')]
  const head = (i) => heads()[i]
  const inboxOf = (i) => head(i)?.closest('.nav-group')?.querySelector('.item')?.textContent
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2 && heads().length >= 2)
  await sleep(1200)
  seen.push(`inboxes before: ${inboxOf(0)} / ${inboxOf(1)}`)

  await say('A right-click on an account opens its menu', 2000)
  await rightClick(head(0))
  await until('the menu', () => menu().length)
  await sleep(1400)
  seen.push(`menu: ${menu().join(' | ')}`)

  await click(menuItem('Mark Inbox read'))
  await until('the inbox read', () => !/\d$/.test(inboxOf(0)))
  await sleep(1500)
  seen.push(`after marking read: ${inboxOf(0)}; toast: ${$('.toast')?.textContent}`)

  await say('Z undoes it', 1600)
  await press('Z', () => keydown(document.body, 'z'))
  await until('the unread back', () => /\d$/.test(inboxOf(0)))
  await sleep(1400)
  seen.push(`after undo: ${inboxOf(0)}`)

  await say('Fetch now checks the account’s server again', 2000)
  await rightClick(head(1))
  await until('the menu', () => menu().length)
  await sleep(700)
  await click(menuItem('Fetch now'))
  await sleep(1500)
  seen.push(`after fetch: toast ${$('.toast')?.textContent ?? 'none'}`)

  await say('New message writes from that account', 2000)
  await rightClick(head(1))
  await until('the menu', () => menu().length)
  await sleep(700)
  await click(menuItem('New message'))
  await until('the composer', () => $('.composer'))
  await sleep(2000)
  const from = [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === 'From')
  seen.push(`composer from: ${from?.querySelector('select')?.selectedOptions[0]?.textContent ?? from?.textContent}`)
  return seen
}
