// Offline, more of it: formatted mail reads from the copy as it shows online, the unread count comes from the copy, and
// snoozing, muting and making and renaming a folder wait with the rest, and are done once the servers are back.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, pointAt, row, network }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const sign = () => $('.offline-sign')
  const toast = () => $('[role=status]')?.textContent?.trim() || $('.toast')?.textContent?.trim() || 'no toast'
  const items = () => [...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim())
  const item = (re) => [...document.querySelectorAll('.palette-item')].find((i) => re.test(i.textContent))
  const input = () => $('.palette-input input')
  const enter = () => press('↵', () => keyHere('Enter'))
  const sidebarRow = (name) => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const inboxCount = () => sidebarRow('Inbox')?.querySelector('.count')?.textContent ?? '0'
  const folders = () => [...document.querySelectorAll('.sidebar .item .name')].map((n) => n.textContent).join(', ')
  /** Waits until `check` holds, for up to `ms`. */
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  async function menu(name, choice) {
    const el = sidebarRow(name)
    await pointAt(el)
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + r.height / 2 }))
    await sleep(900)
    await click([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent === choice))
  }

  await say('Dispatch, online', 1800)
  // The first sync keeps the HTML of recent mail on this Mac.
  await sleep(2500)
  seen.push(`online: ${subjects().join(', ')}; inbox unread ${inboxCount()}`)

  await say('The connection drops…')
  await network(false)
  await sleep(800)
  await say('…and a newsletter still opens formatted, from the copy on this Mac')
  seen.push(`offline: ${subjects().join(', ')}`)
  await until(() => row(/October at Northwind/), 8000)
  await click(row(/October at Northwind/))
  await until(() => $('.reader iframe.mail'))
  await sleep(800)
  const frame = $('.reader iframe.mail').contentDocument
  seen.push(`reading offline: ${frame?.querySelector('h1')?.textContent}; ${frame?.querySelectorAll('td').length} table cells`)
  await say('As it shows online, without its pictures', 2600)
  await until(() => inboxCount() !== seen[0].match(/unread (\d+)/)[1], 5000).catch(() => {})
  seen.push(`inbox unread after reading offline: ${inboxCount()}`)
  await say('Reading it counts too: the unread count comes from this Mac', 2400)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)

  await say('H snoozes “Team offsite in May” until tomorrow')
  await click(row(/Team offsite in May/))
  await sleep(900)
  await press('H', () => keydown(document.body, 'h'))
  await sleep(900)
  seen.push(`snooze offers: ${items().slice(0, 4).join(' | ')}`)
  await click(item(/^Tomorrow/))
  await sleep(1400)
  const heading = () => $('.reader h1')?.textContent ?? 'the list'
  seen.push(`after snoozing: toast: ${toast()}; now reading ${heading()}; sidebar: ${folders()}`)
  await say('Its Snoozed folder is made once the server answers', 2200)

  await say('⇧M mutes the book club thread')
  if (row(/Book club/)) await click(row(/Book club/))
  await sleep(900)
  await press('⇧M', () => keydown(document.body, 'M', { shiftKey: true }))
  await sleep(1400)
  seen.push(`after muting: toast: ${toast()}; now reading ${heading()}`)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)
  seen.push(`inbox: ${subjects().join(', ')}`)

  await say('⌘K → New folder works offline too')
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await typeIn(input(), 'New folder', 60)
  await sleep(300)
  await enter()
  await typeIn(input(), 'Clients', 80)
  await sleep(400)
  await enter()
  await sleep(1400)
  seen.push(`after making Clients: ${folders()}`)
  await say('…and renaming it from its menu')
  await menu('Clients', 'Rename…')
  await sleep(300)
  await typeIn(input(), 'Customers', 70)
  await sleep(400)
  await enter()
  await sleep(1400)
  seen.push(`after renaming: ${folders()}`)

  await say('The cloud lists what waits, in the order you did it')
  await click(sign())
  await sleep(1800)
  seen.push(`waiting: ${items().join(' | ')}`)
  await press('Esc', () => keyHere('Escape'))

  await say('The connection is back')
  await network(true)
  await click(sign())
  await sleep(700)
  await click(item(/Try again now/))
  await until(() => !sign(), 25000)
  await until(() => /is back/.test(toast()), 10000).catch(() => {})
  seen.push(`back: ${toast()}`)
  await say('All of it is done on the server, in order', 2600)

  await say('“Team offsite in May” waits in Snoozed until tomorrow')
  await press('G H', () => (keydown(document.body, 'g'), keydown(document.body, 'h')))
  await until(() => subjects().includes('Team offsite in May'), 15000).catch(() => {})
  seen.push(`Snoozed: ${subjects().join(', ')}`)
  await sleep(1800)
  await say('…and Customers is a folder on the server')
  await click(sidebarRow('Customers'))
  await sleep(1800)
  seen.push(`sidebar: ${folders()}; showing ${$('.sidebar .item.on .name')?.textContent}`)
  await say('')
  return seen
}
