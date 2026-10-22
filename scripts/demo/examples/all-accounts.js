// All accounts at the top of the sidebar: every account's inbox, Sent and Done together, the G keys going there, the +
// that adds an account beside it, Calendar and People at the foot, and Settings → Appearance turning it off and on.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const section = (name) => [...document.querySelectorAll('.sidebar-account')].find((s) => s.querySelector('.account-head .name')?.textContent === name)
  const folder = (name, label) => [...(section(name)?.querySelectorAll('.item') ?? [])].find((i) => i.querySelector('.name')?.textContent === label)
  const where = () => `${document.querySelector('header h1')?.textContent}: ${[...document.querySelectorAll('.row')].map((r) => `${r.querySelector('.subject')?.textContent} (${r.querySelector('.tag')?.textContent ?? 'no tag'})`).join(', ')}`
  const together = () => [...(section('All accounts')?.querySelectorAll('.item .name') ?? [])].map((n) => n.textContent)
  const go = (k) => (keydown(document.body, 'g'), keydown(document.body, k))
  const until = async (test, timeout = 8000) => {
    for (const end = Date.now() + timeout; Date.now() < end && !test(); ) await sleep(100)
  }

  await until(() => document.querySelectorAll('.row').length === 3)
  await say('All accounts, at the top of the sidebar', 2200)
  seen.push(`All accounts lists: ${together().join(', ')}`)
  seen.push(where())
  await say('Inbox, Drafts, Sent and Done of every account together', 2400)

  await say('G T: every account’s Sent, in one list')
  await press('G T', () => go('t'))
  await until(() => document.querySelectorAll('.row').length === 3)
  await sleep(900)
  seen.push(where())
  await say('Each conversation tagged by its account', 2000)

  await click(folder('All accounts', 'Done'))
  await until(() => document.querySelectorAll('.row').length === 2)
  await sleep(900)
  seen.push(where())
  await say('Done too, across both accounts', 1800)

  await say('An account’s own folder has just its own')
  await click(folder('mila@studio.test', 'Sent'))
  await until(() => document.querySelectorAll('.row').length === 2)
  await sleep(900)
  seen.push(where())

  await click(folder('All accounts', 'Inbox'))
  await until(() => document.querySelectorAll('.row').length === 3)
  await sleep(600)
  seen.push(where())

  await say('Calendar and People stay at the foot of the sidebar', 2200)
  seen.push(`foot: ${[...document.querySelectorAll('.sidebar-foot .item .name')].map((n) => n.textContent).join(', ')}`)

  await say('The + beside All accounts adds another account')
  const add = section('All accounts').querySelector('[aria-label="Add account"]')
  await click(add)
  await sleep(1400)
  seen.push(`+ opened: ${document.querySelector('.settings h2, .sheet h2, [role=dialog] h2')?.textContent ?? 'nothing'}`)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)

  await say('Settings → Appearance can leave All accounts out')
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(700)
  await click([...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.includes('Appearance')))
  await sleep(700)
  const toggle = [...document.querySelectorAll('.switch')].find((s) => s.textContent.includes('All accounts'))
  toggle.scrollIntoView({ block: 'center' })
  await sleep(600)
  await click(toggle.querySelector('input'))
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1000)
  seen.push(`turned off: All accounts ${section('All accounts') ? 'shows' : 'gone'}, first line: ${$('.sidebar-list > *')?.textContent}, ${where()}`)
  await say('Without it, Dispatch opens on the first account, with Add account at the top', 2600)
  await say('Its × hides it for good', 1600)
  await click($('.sidebar-add [aria-label="Hide Add account"]'))
  await sleep(800)
  seen.push(`after ×, first line: ${$('.sidebar-list > *')?.querySelector('.name')?.textContent}`)
  await say('Turning All accounts on again')

  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(700)
  await click([...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.includes('Appearance')))
  await sleep(500)
  const again = [...document.querySelectorAll('.switch')].find((s) => s.textContent.includes('All accounts'))
  again.scrollIntoView({ block: 'center' })
  await sleep(400)
  await click(again.querySelector('input'))
  await sleep(900)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1000)
  seen.push(`turned on again: ${together().join(', ')}`)
  await say('All accounts is back', 1400)
  return seen
}
