// A shared mailbox whose member may send only on its behalf: Exchange refuses Send As, Dispatch sends on its behalf, says
// so once, and the copy in the member's own Sent says by whom. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, top }) => {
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
  await sleep(1000)

  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(600)
  await click(inSheet(/^\s*Accounts$/))
  await sleep(400)
  await click(inSheet(/mila@northwind\.test/))
  await until('the field', () => $('.shared-add input'))
  $('.shared-add input').scrollIntoView({ block: 'center' })
  for (const [i] of [...'sales@northwind.test'].entries()) (setValue($('.shared-add input'), 'sales@northwind.test'.slice(0, i + 1)), await sleep(35))
  await click(inSheet(/^Add$/))
  await until('it added', () => $('.shared-mailboxes li'))
  await sleep(600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(400)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  await click(folderOf('sales@northwind.test', 'Inbox'))
  await until('its inbox', () => subjects().includes('A quote for 40 chairs'))
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('40 chairs')))
  await sleep(900)

  await say('You may send from this shared mailbox only on its behalf', 2000)
  await press('R', () => keydown(document.body, 'r'))
  await until('the composer', () => $('.composer'))
  await sleep(500)
  await typeIn(top(), 'Hello Tom,\n\nthe quote follows tomorrow.', 38)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await until('the toast', () => $('.toast')?.textContent.includes('on its behalf'), 25000)
  await sleep(2600)
  seen.push(`said: ${$('.toast').textContent}`)
  await say('Exchange refused Send As, so it went on the mailbox’s behalf', 2400)

  await click(folderOf('mila@northwind.test', 'Sent'))
  await until('the copy', () => subjects().some((s) => s.includes('40 chairs')))
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('40 chairs')))
  await until('by whom', () => $('.reader-message .reader-who .by'))
  await sleep(1800)
  seen.push(`your Sent: ${$('.reader-message .reader-who').innerText.replace(/\s+/g, ' ')}`)
  await say('Its copy is in your own Sent, by you', 2000)
  return seen
}
