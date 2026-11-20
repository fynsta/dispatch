// People in the sidebar, the one picked in the person panel beside, found by typing; and the menu of what can be done
// with someone, from a contact, their profile in the panel, and a right-click on them in a conversation.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, pointAt }) => {
  const seen = []
  const contacts = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const shown = () => $('aside.person h2')?.textContent ?? 'nobody'
  const menu = () => [...document.querySelectorAll('.context-menu button')].map((b) => b.textContent)
  const choose = (label) => click([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent.startsWith(label)))
  const list = () => [...document.querySelectorAll('.list-row:not(.contact) .subject')].map((s) => s.textContent)
  const key = (label, k = label.toLowerCase()) => press(label, () => keydown(document.body, k))
  async function rightClick(el) {
    await pointAt(el)
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + r.height / 2 }))
    await sleep(1000)
  }
  // The sidebar's People until the list has loaded.
  await until('the list', () => $('.list-row'), 10000).catch(() => null)
  await sleep(1500)

  await say('People, in the sidebar', 1200)
  await click([...document.querySelectorAll('.sidebar .item')].find((b) => b.textContent === 'People'))
  await until('the contacts', () => contacts().length, 10000).catch(() => null)
  await sleep(800)
  seen.push(`contacts: ${contacts().join(', ')}`)
  await say('Everyone you’ve written to, the last first', 2000)
  seen.push(`panel shows: ${shown()}`)
  await say('J and K go through them, the panel beside follows')
  await key('J')
  await sleep(700)
  await key('J')
  await sleep(1200)
  seen.push(`after J J, panel shows: ${shown()}`)

  await say('/ finds someone by name, address or organisation')
  await key('/')
  await typeIn($('.contacts-find input'), 'northwind', 90)
  await sleep(1000)
  seen.push(`"northwind" finds: ${contacts().join(', ')}`)
  await say('↵ shows all mail with them')
  await press('↵', () => keyHere('Enter'))
  await sleep(1800)
  seen.push(`search: ${$('.search-field input')?.value}; list: ${list().join(', ')}`)

  await say('G P goes back to People')
  await key('G')
  await key('P')
  await sleep(1200)
  await say('A click on someone’s profile shows what can be done with them')
  await click($('aside.person .profile'))
  seen.push(`menu on ${shown()}: ${menu().join(' | ')}`)
  await sleep(2200)
  await press('Esc', () => keyHere('Escape'))
  await sleep(800)

  await say('So does a right-click on a contact')
  await rightClick([...document.querySelectorAll('.list-row.contact')].find((r) => /Mira/.test(r.textContent)))
  seen.push(`right-click menu: ${menu().join(' | ')}`)
  await sleep(1200)
  await choose('Files with')
  await sleep(1800)
  seen.push(`search: ${$('.search-field input')?.value}; list: ${list().join(', ')}`)

  await say('And in a conversation, a right-click on someone')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1200)
  await click([...document.querySelectorAll('.list-row')].find((r) => /Team offsite/.test(r.textContent)))
  await sleep(1500)
  await rightClick($('.reader .reader-message .meta strong'))
  seen.push(`in the reader: ${menu().join(' | ')}`)
  await sleep(1400)
  await say('Write to them, from any of these')
  await choose('Write to')
  await sleep(1500)
  seen.push(`composer to: ${[...document.querySelectorAll('.composer .field input')][0]?.value ?? 'no composer'}`)
  await sleep(1200)
  await say('')
  return seen
}
