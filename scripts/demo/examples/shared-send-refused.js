// A shared mailbox you may read but not send from: Exchange refuses the first reply, and the composer asks before the
// next. Nothing says what a member may send as beforehand, so a refusal is what Dispatch remembers. Run with PROVIDERS=1.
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
  const reply = async (text) => {
    // In the list, the conversation is opened first; open already, R answers it.
    const row = [...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('40 chairs'))
    if (row) (await click(row), await sleep(800))
    await press('R', () => keydown(document.body, 'r'))
    await until('the composer', () => $('.composer'))
    await sleep(500)
    await typeIn(top(), text, 38)
    await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  }
  await until('the inbox', () => subjects().length >= 1)
  await sleep(1000)

  await say('A shared mailbox you may read but not send from', 1800)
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
  await sleep(800)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(400)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  await click(folderOf('sales@northwind.test', 'Inbox'))
  await until('its inbox', () => subjects().includes('A quote for 40 chairs'))
  await sleep(900)

  await say('Nothing says beforehand whether you may send from it', 1800)
  await reply('Hello Tom,\n\nthe quote follows tomorrow.')
  // The message comes back into the composer, with why it didn't go.
  await until('the message back', () => $('.composer .error'), 20000)
  await sleep(600)
  seen.push(`after the first reply: ${$('.composer .error').textContent}`)
  await say('Exchange refuses it: it comes back, saying why', 2400)
  await say('Dispatch remembers: sending from it again asks first', 2000)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await until('the question', () => $('.ask'), 5000).catch(() => {})
  await sleep(1800)
  seen.push(`asked: ${$('.ask')?.getAttribute('aria-label') ?? 'nothing'} / ${$('.ask span')?.textContent ?? ''}`)
  await say('Esc goes back to writing; once a message goes, it asks no more', 2400)
  await press('Esc', () => keyHere('Escape'))
  await sleep(1000)
  return seen
}
