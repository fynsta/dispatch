// Linked to a Dispatch server: done in Snoozed and taken back with Z, the snooze is the server's again, to wake the mail
// while the Mac sleeps.
async ({ sleep, $, say, press, keydown, typeIn, click, button, row, servers }) => {
  const seen = []
  const item = (re) => [...document.querySelectorAll('.palette-item')].find((i) => re.test(i.textContent))
  const panel = () => $('.server-settings')?.innerText.replace(/\s+/g, ' ').trim() ?? 'no section'
  const subjects = () => [...document.querySelectorAll('.list-row')].map((r) => `${r.querySelector('.subject').textContent}${r.querySelector('.date.wakes') ? ` (${r.querySelector('.date').title})` : ''}`).join(' | ')
  const go = (key) => press(`G ${key.toUpperCase()}`, () => (keydown(document.body, 'g'), keydown(document.body, key)))
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}; ${panel()}; ${subjects()}`)
      await sleep(200)
    }
  }
  const openSection = async () => {
    await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
    await sleep(700)
    await click($('#settings-server'))
    await sleep(700)
  }
  const closeSection = () => press('Esc', () => keydown(document.body, 'Escape'))

  await say('Linked to a Dispatch server', 1200)
  await openSection()
  const [address, token] = document.querySelectorAll('.server-settings input')
  await typeIn(address, servers.dispatch.url, 20)
  await typeIn(token, servers.dispatch.token, 20)
  await click(button(/Link this Mac/))
  await until(() => /holds 1 account/.test(panel()))
  await closeSection()
  await sleep(600)

  await say('Team offsite is snoozed until tomorrow, on the server')
  await click(row(/Team offsite in May/))
  await sleep(900)
  await press('H', () => keydown(document.body, 'h'))
  await sleep(900)
  await click(item(/^Tomorrow/))
  await sleep(1200)
  await openSection()
  await until(() => /1 snooze/.test(panel()))
  seen.push(`after snoozing: ${panel()}`)
  await closeSection()

  await go('h')
  await until(() => /Team offsite/.test(subjects()))
  await sleep(600)
  seen.push(`Snoozed: ${subjects()}`)
  await say('In Snoozed, E marks it done, and the server lets it go')
  await press('E', () => keydown(document.body, 'e'))
  await until(() => !/Team offsite/.test(subjects()))
  await openSection()
  await until(() => /0 snoozes/.test(panel()))
  seen.push(`server after E: ${panel()}`)
  await closeSection()
  await say('Z takes that back')
  await press('Z', () => keydown(document.body, 'z'))
  await until(() => /Team offsite.*Comes back/.test(subjects()))
  seen.push(`after E and Z: ${subjects()}`)
  await openSection()
  await until(() => /1 snooze/.test(panel()))
  seen.push(`server after Z: ${panel()}`)
  await say('…and the server holds its snooze again, to wake it on time', 2600)
  await closeSection()
  return seen
}
