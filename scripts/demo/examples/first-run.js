async ({ sleep, until, $, say, press, keydown, setValue, typeIn, click, button, servers }) => {
  const seen = []
  const input = (label) => [...document.querySelectorAll('label')].find((l) => l.querySelector('span')?.textContent === label)?.querySelector('input')
  const address = () => $('.welcome-field input')
  const replace = async (el, text) => (setValue(el, ''), await typeIn(el, text))
  const service = () => `${$('.service-icon')?.classList[1]}: ${$('.service-head')?.textContent}`
  const tour = () => $('.tour-card h3')?.textContent ?? 'no tour'
  async function lookUp(text) {
    await replace(address(), text)
    await click($('.welcome-field .go'))
    await until('the service', () => $('.service-head'), 60000)
  }
  async function back() {
    await click(button(/Back/))
    await until('the address field', () => address())
  }

  await sleep(1600)
  seen.push(`welcome: art ${Boolean($('.welcome-art'))}, field ${Boolean(address())}, text: "${$('.welcome-start').innerText.trim()}"`)
  await say('The first run asks for your address, and nothing else', 2600)

  await lookUp('nora@gmail.com')
  seen.push(`gmail → ${service()}`)
  await say('Then it shows whose the address is: Google…', 2200)
  await back()
  await lookUp('nora@icloud.com')
  seen.push(`icloud → ${service()}; guide: ${$('.app-password h3')?.textContent}`)
  await say('…iCloud, saying it needs an app password…', 2600)
  await back()
  await lookUp('nora@test.local')
  seen.push(`test.local → ${service()}`)
  await say('…or any other host, over IMAP', 2200)

  await typeIn(input('Your name, as recipients see it'), 'Nora Becker')
  await typeIn(input('Password'), 'pass')
  await click(button(/^Add account$/))
  await until('the error', () => $('.accounts .error'), 60000)
  seen.push(`no server: ${$('.accounts .error').textContent}`)
  await say('A server that isn’t there is said in words, and its settings open', 3000)
  await replace(input('IMAP server'), 'localhost')
  await replace(document.querySelectorAll('.account-server-port input')[0], String(servers.imap))
  await replace(input('SMTP server'), 'localhost')
  await replace(document.querySelectorAll('.account-server-port input')[1], String(servers.smtp))
  await click(button(/^Add account$/))

  await until('the question', () => button(/^Mail only/))
  const rail = () => [...document.querySelectorAll('.section-rail button')].map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()).join(', ')
  seen.push(`asked: ${$('.confirm').innerText.replace(/\s+/g, ' ').trim()}; rail: ${rail()}`)
  await say('Then it asks once whether to use the calendar too', 2600)
  await click(button(/^Mail only/))
  await until('the rail without Calendar', () => !/Calendar/.test(rail()))
  seen.push(`mail only → rail: ${rail()}`)

  await until('the tour', () => $('.tour-card') && $('.list .list-row[data-selected]'))
  await sleep(900)
  seen.push(`tour: ${tour()} (${$('.tour-card .muted').textContent})`)
  await say('The first inbox starts a tour, pointing at one thing at a time', 3000)
  await press('J', () => keydown(document.body, 'j'))
  await until('the next step', () => tour() !== 'Your inbox')
  seen.push(`after J: ${tour()}`)
  await say('Doing what a step asks goes on to the next', 2400)
  await press('O', () => keydown(document.body, 'o'))
  await until('the “Back to the list” step', () => tour() === 'Back to the list')
  seen.push(`after O: ${tour()}`)
  await sleep(1600)
  await press('U', () => keydown(document.body, 'u'))
  await until('the “Done with it” step', () => tour() === 'Done with it')
  seen.push(`after U: ${tour()}`)
  await say('The rest goes on with Continue', 2200)
  for (let i = 0; i < 2; i++) {
    await click($('.tour-card .primary'))
    await sleep(1400)
    seen.push(`then: ${tour()}`)
  }
  await click($('.tour-card .primary'))
  seen.push(`after Finish: ${tour()}`)
  await say('⌘K → Tour: General starts it again', 2200)
  await say('')
  return seen
}
