// Snooze for me: in a shared mailbox, H leaves the mail where the team sees it and takes it out of this Mac's list until
// its time, when it comes back at the top. Run with PROVIDERS=1 SPEED=1, as the backend wakes it in real time.
async ({ sleep, $, say, press, keydown, typeIn, click }) => {
  const seen = []
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const folderOf = (address, name) => {
    const section = [...document.querySelectorAll('.sidebar-account')].find((s) => s.querySelector('.account-head')?.textContent.includes(address))
    return [...(section?.querySelectorAll('button') ?? [])].find((b) => !b.closest('.account-head') && b.textContent.trim().startsWith(name))
  }
  const setValue = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => subjects().length >= 1)
  await sleep(800)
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
  await click(folderOf('sales@northwind.test', 'Inbox'))
  await until('its inbox', () => subjects().length === 2)
  await sleep(1200)
  seen.push(`shared inbox: ${subjects().join(' | ')}`)

  await say('In a shared mailbox, H snoozes it for you alone', 2200)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(500)
  const picked = $('.list-row.selected .subject, .list-row[aria-selected="true"] .subject')?.textContent
  await press('H', () => keydown(document.body, 'h'))
  await until('the picker', () => document.querySelector('input[placeholder^="Snooze until"]'))
  await sleep(500)
  await typeIn(document.querySelector('input[placeholder^="Snooze until"]'), 'in 1 minute')
  await sleep(400)
  await press('↵', () => keydown(document.querySelector('input[placeholder^="Snooze until"]'), 'Enter'))
  await until('it gone', () => subjects().length === 1)
  await sleep(1600)
  seen.push(`snoozed “${picked}”: ${$('.toast')?.textContent} / left: ${subjects().join(' | ')}`)
  await say('It stays in the mailbox for the team, and leaves only your list', 2400)

  await say('A minute on, it comes back at the top', 1800)
  await until('it back', () => subjects().length === 2, 150000)
  await sleep(1800)
  seen.push(`back: ${subjects().join(' | ')}`)
  return seen
}
