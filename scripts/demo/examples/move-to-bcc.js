// A name in a message's header shows its person in the panel; and with more than ten of a contact group in To, the
// composer says they would see each other's addresses, and Move to Bcc puts them where they don't. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, typeIn, click, field, recipients }) => {
  const seen = []
  const options = () => [...document.querySelectorAll('.suggestion')].map((o) => o.textContent)
  const panel = () => $('aside.person h2')?.textContent
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2)
  await sleep(1200)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('Next book?')))
  await until('the reader', () => $('.reader-message .person-name'))
  await sleep(1400)

  await say('A click on a name in the message shows them in the panel', 2000)
  await click([...document.querySelectorAll('.reader-message .reader-who .person-name')].find((b) => b.textContent === 'Tom Berger'))
  await until('Tom in the panel', () => panel() === 'Tom Berger' && $('aside.person .numbers'))
  await sleep(2000)
  seen.push(`panel: ${panel()}, ${$('aside.person .numbers')?.textContent}`)
  await click([...document.querySelectorAll('.reader-message .reader-who .person-name')].find((b) => b.textContent === 'Mara Klein'))
  await until('Mara in the panel', () => panel() === 'Mara Klein')
  await sleep(1800)
  seen.push(`panel: ${panel()}, ${$('aside.person .numbers')?.textContent}`)

  await say('Writing to a big group', 1600)
  await press('C', () => keydown(document.body, 'c'))
  await until('the composer', () => field('To'))
  await sleep(500)
  await typeIn(field('To'), 'book')
  await until('the suggestion', () => options().length > 0)
  await sleep(800)
  await press('↵', () => keydown(field('To'), 'Enter'))
  await until('the concern', () => $('.note.exposed'))
  await sleep(1200)
  seen.push(`said: ${$('.note.exposed').textContent}`)
  await say('Everyone would see everyone’s address', 2000)
  await click([...$('.note.exposed').querySelectorAll('button')].find((b) => b.textContent === 'Move to Bcc'))
  await until('Bcc', () => field('Bcc') && recipients('Bcc'))
  await sleep(1600)
  seen.push(`To: "${recipients('To')}"`, `Bcc: ${recipients('Bcc').split(', ').length} people`, `note: ${$('.note.exposed') ? 'still there' : 'gone'}`)
  await say('Move to Bcc keeps them from each other', 2000)
  return seen
}
