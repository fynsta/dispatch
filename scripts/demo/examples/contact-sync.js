// Live sync: Jonas is in Gmail and in Outlook. Synced once from the banner, the two are linked. Then his Outlook card
// changes on the phone, a new title and number; once Dispatch reads Outlook's contacts again (every quarter hour, or now
// with Read again), Gmail's card is given the change too. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, contactChanged }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const banner = () => $('.contacts-duplicates')
  const group = () => [...document.querySelectorAll('.contact-merge-row')].map((r) => `${r.querySelector('strong').textContent} (${[...r.querySelectorAll('.contact-merge-where > *')].map((s) => s.textContent).join(': ')})`)
  const panel = () => $('aside.person')?.innerText.replace(/\s+/g, ' ') ?? ''
  const key = (label, k = label.toLowerCase(), mods = {}) => press(label, () => keydown(document.body, k, mods))
  const here = (label, k) => press(label, () => keyHere(k))
  async function until(what, ready, ms = 30000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2)
  await key('G')
  await key('P')
  await until('the banner', () => banner(), 40000)
  await sleep(800)
  await say('Jonas is in Gmail and in Outlook', 1800)
  await click(banner().querySelector('button'))
  await until('the sheet', () => group().length)
  await sleep(900)
  seen.push(`sheet: ${group().join(' / ')}`)
  await say('Sync gives both copies everything, and keeps them in sync from now on', 2600)
  await here('↵', 'Enter')
  await until('none left', () => !group().length)
  await here('Esc', 'Escape')
  await until('the banner gone', () => !banner(), 40000)
  await click([...document.querySelectorAll('.list-row.contact')].find((r) => r.textContent.includes('Jonas')))
  await until('Jonas’s panel with Outlook’s number', () => panel().includes('4455667'), 40000)
  // The sync waits ten seconds for Undo, which the backend keeps in real time: three times as long at the page's speed.
  await sleep(36000)
  seen.push(`panel after sync: ${panel().slice(0, 160)}`)

  await say('On his phone, Jonas’s Outlook card gets a new title and number', 2600)
  seen.push(`phone: ${JSON.stringify(await contactChanged({ account: 'mila@fieldwork.de', email: 'jonas@northwind.test', title: 'Head of Sales', mobile: '+49 151 7778889' }))}`)
  await say('Dispatch reads Outlook’s contacts every quarter hour; Read again does it now', 2800)
  await key('⌘K', 'k', { metaKey: true })
  await until('the palette', () => $('.palette input'))
  await typeIn($('.palette input'), 'address books', 50)
  await sleep(400)
  await here('↵', 'Enter')
  const again = () => $('[aria-label="Read Outlook contacts of mila@fieldwork.de again"]')
  await until('the address books', () => again() && !again().disabled)
  await sleep(800)
  await click(again())
  await until('read again', () => !again().disabled)
  await sleep(600)
  await here('Esc', 'Escape')
  await until('the change in Gmail too', () => panel().includes('Head of Sales') && panel().includes('7778889'), 60000)
  await sleep(1200)
  seen.push(`panel after the phone: ${panel().slice(0, 160)}`)
  await say('Gmail’s card has the new title and number too', 2400)
  return seen
}
