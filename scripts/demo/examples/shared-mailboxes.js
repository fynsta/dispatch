// Shared mailboxes: a Microsoft account's settings add a team's shared mailbox by its address. Microsoft hasn't allowed
// shared mailboxes yet, so signing in again asks for them, and the mailbox opens as an account of its own; one the
// organisation never gave access to says so. A reply goes out from the shared address. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, top, consent }) => {
  const seen = []
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const sidebar = () => [...document.querySelectorAll('.sidebar-account .account-head .name')].map((a) => a.textContent.trim())
  // A folder of the account with `address` in the sidebar, by its name.
  const folderOf = (address, name) => {
    const section = [...document.querySelectorAll('.sidebar-account')].find((s) => s.querySelector('.account-head')?.textContent.includes(address))
    return [...(section?.querySelectorAll('button') ?? [])].find((b) => !b.closest('.account-head') && b.textContent.trim().startsWith(name))
  }
  const field = () => $('.shared-add input')
  // An email field has no caret for typeIn to type at.
  const setValue = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const typeAddress = async (address) => {
    for (let i = 1; i <= address.length; i++) (setValue(field(), address.slice(0, i)), await sleep(45))
  }
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => subjects().length >= 2)
  await sleep(1200)
  seen.push(`inbox: ${subjects().join(' | ')}`)

  await say('A team’s shared mailbox, added to your Microsoft account', 2000)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(700)
  await click(inSheet(/^\s*Accounts$/))
  await sleep(400)
  await click(inSheet(/mila@northwind\.test/))
  await until('the account’s settings', () => field())
  field().scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(900)
  await say('Its address, under Shared mailboxes', 1400)
  await typeAddress('info@northwind.test')
  await click(inSheet(/^Add$/))
  await until('the offer to sign in again', () => inSheet(/Sign in to Microsoft again/))
  await sleep(600)
  seen.push(`first try: ${$('.allow-access')?.textContent}`)
  await say('Microsoft hasn’t allowed shared mailboxes yet: signing in again asks', 2000)
  await click(inSheet(/Sign in to Microsoft again/))
  const asked = await consent()
  seen.push(`consent asked for: ${JSON.stringify(asked)}`)
  await until('the shared mailbox in the list', () => $('.shared-mailboxes li'))
  await sleep(900)
  seen.push(`shared mailboxes: ${[...document.querySelectorAll('.shared-mailboxes li')].map((li) => li.textContent).join(' | ')}`)
  await say('It opens as an account of its own', 1600)

  await say('One the organisation never gave you says so', 1600)
  await typeAddress('payroll@northwind.test')
  await click(inSheet(/^Add$/))
  await until('the refusal', () => $('.account-settings .error'))
  await sleep(1400)
  seen.push(`payroll: ${$('.account-settings .error').textContent}`)
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(500)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)

  await say('Its mail, beside yours', 1600)
  await click(folderOf('info@northwind.test', 'Inbox'))
  await until('the shared inbox', () => subjects().includes('Invoice 2026-114'))
  await sleep(1200)
  seen.push(`shared inbox: ${subjects().join(' | ')}`)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('Invoice 2026-114')))
  await sleep(1000)
  await say('A reply goes out from the shared address', 1800)
  await press('R', () => keydown(document.body, 'r'))
  await until('the composer', () => $('.composer'))
  await sleep(600)
  const from = [...document.querySelectorAll('.composer label.field')].find((l) => l.textContent.startsWith('From'))?.querySelector('select')
  seen.push(`from: ${from ? from.selectedOptions[0].textContent : 'no choice, the account’s own'}`)
  await typeIn(top(), 'Hello Tom,\n\nhere it is again.', 38)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(6500)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  await say('Its copy is in the shared mailbox’s Sent', 1400)
  await click(folderOf('info@northwind.test', 'Sent'))
  await until('Sent', () => subjects().some((s) => /Invoice/.test(s)), 10000).catch(() => {})
  await sleep(2400)
  seen.push(`shared Sent: ${subjects().join(' | ')}`)
  seen.push(`sidebar: ${sidebar().join(' | ')}`)

  await say('What Microsoft keeps from apps, its settings say', 1800)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(700)
  await click(inSheet(/^\s*Accounts$/))
  await sleep(400)
  await click(inSheet(/info@northwind\.test/))
  await until('its settings', () => $('.account-settings .mailbox-buttons'))
  $('.account-settings .mailbox-buttons').scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(2600)
  seen.push(`its settings: ${[...document.querySelectorAll('.account-settings .mailbox-buttons button')].map((b) => b.textContent).join(' | ')} / ${$('.account-settings .mailbox-buttons + .hint')?.textContent}`)
  return seen
}
