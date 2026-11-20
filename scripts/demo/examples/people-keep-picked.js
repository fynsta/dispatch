// The one picked in People stays picked when the list moves around them: renamed in A–Z, and blocked then let back with Z,
// when they go back where their mail puts them. The contacts are a CardDAV address book's (Radicale).
async ({ sleep, until, $, say, press, keydown, setValue }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row.contact')].map((r) => r.querySelector('strong').textContent)
  const row = (name) => [...document.querySelectorAll('.list-row.contact')].find((r) => r.querySelector('strong')?.textContent === name)
  const picked = () => $('.list-row.contact[data-selected] strong')?.textContent
  const panel = () => $('aside.person h2')?.textContent
  const key = (label, k = label.toLowerCase(), mods = {}) => press(label, () => keydown(document.body, k, mods))
  async function pick(name) {
    while (picked() !== name) await key(rows().indexOf(name) > rows().indexOf(picked()) ? 'J' : 'K')
  }

  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3, 30000)
  await key('G')
  await key('P')
  await until('People', () => rows().includes('Clara Neumann'), 60000)
  await sleep(1200)

  await say('A to Z, with Björn picked', 1400)
  await key('⇧O', 'O', { shiftKey: true })
  await sleep(1200)
  await pick('Björn Lund')
  await sleep(800)
  await say('Renamed, he moves to the end, and stays picked')
  await key('E')
  await until('the form', () => $('.contact-edit input'), 30000)
  const name = $('.contact-edit input')
  setValue(name, 'Zacharias Lund')
  await sleep(600)
  await press('⌘↵', () => name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true })))
  await until('renamed', () => row('Zacharias Lund'), 30000)
  await sleep(2000)
  seen.push(`after renaming in A–Z: ${rows().join(' | ')}; picked ${picked()}; panel ${panel()}`)

  await say('Recent: Tom, blocked, and Z lets him back', 1600)
  await key('⇧O', 'O', { shiftKey: true })
  await sleep(1200)
  await pick('Tom Becker')
  seen.push(`recent: ${rows().join(' | ')}`)
  await key('.')
  await sleep(700)
  ;[...document.querySelectorAll('.context-menu button')].find((b) => b.textContent === 'Block').click()
  await until('blocked', () => /^Blocked/.test($('[role=status]')?.textContent ?? ''), 30000)
  await sleep(1500)
  await key('Z')
  await until('let back', () => /no longer blocked/.test($('[role=status]')?.textContent ?? ''), 30000)
  await sleep(2500)
  seen.push(`after Z: ${rows().join(' | ')}; picked ${picked()}; panel ${panel()}`)
  await say('Back where his mail puts him, still picked', 2000)
  await say('')
  return seen
}
