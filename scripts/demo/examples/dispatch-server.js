// Settings → Dispatch server: linking this Mac to a Dispatch server of one's own, which then holds the account, and
// takes what is snoozed here, to wake it while the Mac sleeps.
async ({ sleep, $, say, press, keydown, typeIn, click, button, row, servers }) => {
  const seen = []
  const items = () => [...document.querySelectorAll('.palette-item')]
  const item = (re) => items().find((i) => re.test(i.textContent))
  const panel = () => $('.server-settings')?.innerText.replace(/\s+/g, ' ').trim() ?? 'no section'
  /** Waits until `check` holds, for up to `ms`. */
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const openSection = async () => {
    await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
    await sleep(700)
    await click($('#settings-server'))
    await sleep(700)
  }

  await say('A Dispatch server of your own stays awake while the Mac sleeps', 2400)
  await openSection()
  await say('Its address, and the token it keeps')
  const [address, token] = document.querySelectorAll('.server-settings input')
  await typeIn(address, servers.dispatch.url, 30)
  await typeIn(token, servers.dispatch.token, 30)
  await click(button(/Link this Mac/))
  await until(() => /Linked to/.test(panel()))
  await until(() => /holds 1 account/.test(panel()))
  seen.push(`linked: ${panel()}`)
  await say('This Mac hands it the account, with its password', 2600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)

  await say('Snoozed here…')
  await click(row(/Team offsite in May/))
  await sleep(900)
  await press('H', () => keydown(document.body, 'h'))
  await sleep(900)
  await click(item(/^Tomorrow/))
  await sleep(1400)
  seen.push(`inbox after snoozing: ${[...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')}`)

  await openSection()
  await until(() => /1 snooze/.test(panel()))
  seen.push(`after snoozing: ${panel()}`)
  await say('…it wakes on the server, even with the Mac asleep', 2800)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  return seen
}
