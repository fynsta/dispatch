// A Microsoft shared mailbox's calendar: Calendars offers to show it as any account's, the account it opens through allows
// it once, and its events come into the calendar. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, typeIn, click, consent }) => {
  const seen = []
  const inSheet = (re) => [...document.querySelectorAll('.sheet button, .settings button')].find((b) => re.test(b.textContent))
  const setValue = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 1)
  await sleep(600)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(500)
  await click(inSheet(/^\s*Accounts$/))
  await sleep(300)
  await click(inSheet(/mila@northwind\.test/))
  await until('the field', () => $('.shared-add input'))
  setValue($('.shared-add input'), 'sales@northwind.test')
  await click(inSheet(/^Add$/))
  await until('it added', () => $('.shared-mailboxes li'))
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(300)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(500)

  await say('A shared mailbox’s calendar shows as any account’s', 2000)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until('the palette', () => $('.palette input'))
  await typeIn($('.palette input'), 'manage calendars')
  await sleep(400)
  await press('↵', () => keydown($('.palette input'), 'Enter'))
  const section = () => [...document.querySelectorAll('.calendar-group')].find((s) => s.textContent.includes('sales@northwind.test'))
  await until('Calendars', () => section())
  await sleep(1000)
  await click([...section().querySelectorAll('button')].find((b) => /Access its calendars/.test(b.textContent)))
  await until('the offer to allow it', () => [...section().querySelectorAll('button')].some((b) => /Sign in to Microsoft again/.test(b.textContent)))
  await sleep(1400)
  seen.push(`asked: ${section().querySelector('.allow-access')?.innerText.replace(/\s+/g, ' ')}`)
  await say('The account it opens through allows it once', 2000)
  await click([...section().querySelectorAll('button')].find((b) => /Sign in to Microsoft again/.test(b.textContent)))
  const asked = await consent()
  seen.push(`consent asked for: ${asked.scopes.filter((s) => s.includes('Calendars')).join(', ')}`)
  await until('its calendars', () => section().textContent.includes('Stop showing its calendars'), 30000)
  await sleep(1400)
  seen.push(`its calendars: ${section().innerText.replace(/\s+/g, ' ')}`)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(400)
  await press('G C', () => (keydown(document.body, 'g'), keydown(document.body, 'c')))
  await until('the week', () => document.body.innerText.includes('Trade fair stand'), 30000)
  await sleep(2000)
  seen.push(`in the calendar: ${['Trade fair stand', 'Sales call: Acme'].filter((s) => document.body.innerText.includes(s)).join(' | ')}`)
  await say('Its events in your calendar', 1800)
  return seen
}
