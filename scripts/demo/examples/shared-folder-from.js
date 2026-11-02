// A mailbox that shares its folders with the account: its inbox lists with its own unread count under Shared, and a reply
// to its mail goes out as that mailbox, which the From line offers among the account's addresses.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, top, shot }) => {
  const seen = []
  const nav = () => [...document.querySelectorAll('nav .item')]
  const item = (name) => nav().find((b) => b.querySelector('.name')?.textContent === name)
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const fromSelect = () => [...document.querySelectorAll('.composer label.field')].find((l) => l.textContent.startsWith('From'))?.querySelector('select')
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the shared inbox', () => item('support@test.local'))
  await until('its unread count', () => item('support@test.local').textContent.match(/\d/))
  await sleep(800)
  seen.push(`support@test.local row: ${item('support@test.local').textContent.trim()}; own inbox: ${item('Inbox')?.textContent.trim()}`)
  await say('The shared inbox counts its own unread mail', 2000)
  await shot('shared-folder-unread')

  await click(item('support@test.local'))
  await until('their inbox', () => subjects().includes('Order 1182 arrived damaged'))
  await sleep(800)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('Order 1182')))
  await sleep(1200)
  await say('Replying to its mail')
  await press('R', () => keydown(document.body, 'r'))
  await until('the composer', () => fromSelect())
  await sleep(800)
  const select = fromSelect()
  seen.push(`From: ${select.selectedOptions[0].textContent}; options: ${[...select.options].map((o) => o.textContent).join(' | ')}`)
  await say('…goes out as the shared mailbox', 2200)
  await typeIn(top(), 'Hello Mara,\n\nwe are sending a new lamp today.\n\nSupport', 25)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(6800)
  return seen
}
