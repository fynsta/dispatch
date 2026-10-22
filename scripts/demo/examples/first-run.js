// A first run: the welcome, a host that wants an app password saying so, a server that isn't there and a refused
// password said in words, and the keys to get around with over the first inbox. The seed leaves Dispatch without an
// account (`welcome`), and `servers` has the test servers' ports to type in.
async ({ sleep, $, say, press, keydown, setValue, typeIn, click, button, servers }) => {
  const seen = []
  const input = (label) => [...document.querySelectorAll('label')].find((l) => l.querySelector('span')?.textContent === label)?.querySelector('input')
  const address = () => $('input[type=email]')
  const until = async (test, ms = 15000) => {
    for (const end = Date.now() + ms; !test(); await sleep(200)) if (Date.now() > end) throw new Error(`Waited in vain for ${test}`)
  }
  const replace = async (el, text) => (setValue(el, ''), await typeIn(el, text))
  const error = () => $('.accounts .error')?.textContent ?? 'none'

  await say('A first run: no account yet', 1400)
  seen.push(`welcome: ${$('.accounts h2')?.textContent} / ${$('.accounts p')?.textContent.slice(0, 60)}…`)
  await say('The welcome says what Dispatch works with', 2600)

  await typeIn(address(), 'nora@icloud.com')
  await click(button(/^Continue$/))
  await until(() => input('Password'))
  seen.push(`iCloud: ${$('.password-note')?.textContent}`)
  await say('iCloud wants an app password: it says so before you type one', 3200)
  await click(button(/Back/))
  await until(() => address())

  await say('An address on a host Dispatch doesn’t know: it guesses the servers')
  await replace(address(), 'nora@test.local')
  await click(button(/^Continue$/))
  await until(() => input('Password'))
  await typeIn(input('Your name, as recipients see it'), 'Nora Becker')
  await typeIn(input('Password'), 'not-it')
  await click(button(/^Add account$/))
  await until(() => $('.accounts .error'))
  seen.push(`no server: ${error()}; server settings open: ${$('.accounts details').open}`)
  await say('A server that isn’t there is said in words, and its settings open', 3200)

  await replace(input('IMAP server'), 'localhost')
  await replace(document.querySelectorAll('.server .port input')[0], String(servers.imap))
  await replace(input('SMTP server'), 'localhost')
  await replace(document.querySelectorAll('.server .port input')[1], String(servers.smtp))
  await click(button(/^Add account$/))
  await until(() => !button(/Checking/) && $('.accounts .error'))
  seen.push(`wrong password: ${error()}`)
  await say('So is a password the server refused', 3000)

  await replace(input('Password'), 'pass')
  await click(button(/^Add account$/))
  await until(() => $('.first-steps') && document.querySelector('.row'))
  seen.push(`first inbox: ${[...document.querySelectorAll('.first-steps li')].map((li) => li.textContent).join(' | ')}`)
  seen.push(`rows: ${[...document.querySelectorAll('.row .subject')].map((s) => s.textContent).join(', ')}`)
  await say('The first inbox starts with the keys to get around with', 3400)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(500)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(500)
  await press('K', () => keydown(document.body, 'k'))
  await sleep(600)
  await click(button(/^Got it$/))
  seen.push(`after Got it: ${$('.first-steps') ? 'still shown' : 'put away'}`)
  await say('Got it puts it away', 1800)
  await say('')
  return seen
}
