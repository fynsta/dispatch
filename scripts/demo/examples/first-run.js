// A first run: the welcome with the address alone, the service's mark once it is looked up (Google, iCloud with its
// app-password note, IMAP for the test host), a server that isn't there said in words, and the tour of the first inbox.
// The seed leaves Dispatch without an account (`welcome`), and `servers` has the test servers' ports to type in.
async ({ sleep, $, say, press, keydown, setValue, typeIn, click, button, servers }) => {
  const seen = []
  const input = (label) => [...document.querySelectorAll('label')].find((l) => l.querySelector('span')?.textContent === label)?.querySelector('input')
  const address = () => $('.welcome-field input')
  const until = async (test, ms = 15000) => {
    for (const end = Date.now() + ms; !test(); await sleep(200)) if (Date.now() > end) throw new Error(`Waited in vain for ${test}`)
  }
  const replace = async (el, text) => (setValue(el, ''), await typeIn(el, text))
  const service = () => `${$('.service-icon')?.classList[1]}: ${$('.service-head')?.textContent}`
  const tour = () => $('.tour-card h3')?.textContent ?? 'no tour'
  // Looks the address up and waits for the next step, which shows whose it is.
  async function lookUp(text) {
    await replace(address(), text)
    await click($('.welcome-field .go'))
    await until(() => $('.service-head'))
  }
  async function back() {
    await click(button(/Back/))
    await until(() => address())
  }

  await sleep(1600)
  seen.push(`welcome: art ${Boolean($('.welcome-art'))}, field ${Boolean(address())}, text: "${$('.welcome-start').innerText.trim()}"`)
  await say('The first run asks for your address, and nothing else', 2600)

  await lookUp('nora@gmail.com')
  seen.push(`gmail → ${service()}`)
  await say('Then it shows whose the address is: Google…', 2200)
  await back()
  await lookUp('nora@icloud.com')
  seen.push(`icloud → ${service()}; note: ${$('.password-note')?.textContent.slice(0, 50)}…`)
  await say('…iCloud, saying it takes an app password…', 2600)
  await back()
  await lookUp('nora@test.local')
  seen.push(`test.local → ${service()}`)
  await say('…or any other host, over IMAP', 2200)

  await typeIn(input('Your name, as recipients see it'), 'Nora Becker')
  await typeIn(input('Password'), 'pass')
  await click(button(/^Add account$/))
  await until(() => $('.accounts .error'))
  seen.push(`no server: ${$('.accounts .error').textContent}`)
  await say('A server that isn’t there is said in words, and its settings open', 3000)
  await replace(input('IMAP server'), 'localhost')
  await replace(document.querySelectorAll('.server .port input')[0], String(servers.imap))
  await replace(input('SMTP server'), 'localhost')
  await replace(document.querySelectorAll('.server .port input')[1], String(servers.smtp))
  await click(button(/^Add account$/))

  await until(() => $('.tour-card') && $('.list .row[data-selected]'))
  await sleep(900)
  seen.push(`tour: ${tour()} (${$('.tour-card .muted').textContent})`)
  await say('The first inbox starts a tour, pointing at one thing at a time', 3000)
  await press('J', () => keydown(document.body, 'j'))
  await until(() => tour() !== 'Your inbox')
  seen.push(`after J: ${tour()}`)
  await say('Doing what a step asks goes on to the next', 2400)
  await press('O', () => keydown(document.body, 'o'))
  await until(() => tour() === 'Back to the list')
  seen.push(`after O: ${tour()}`)
  await sleep(1600)
  await press('U', () => keydown(document.body, 'u'))
  await until(() => tour() === 'Done with it')
  seen.push(`after U: ${tour()}`)
  await say('The rest goes on with Next', 2200)
  for (let i = 0; i < 3; i++) {
    await click($('.tour-card .primary'))
    await sleep(1400)
    seen.push(`then: ${tour()}`)
  }
  await click($('.tour-card .primary'))
  seen.push(`after Done: ${tour()}`)
  await say('⌘K → Take the tour starts it again', 2200)
  await say('')
  return seen
}
