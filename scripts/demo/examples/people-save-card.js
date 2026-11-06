// People's card for someone not saved: Save opens their contact to fill in, and Add to contact… makes the address one
// of a saved contact's instead. The contacts are a CardDAV address book's (Radicale).
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row.contact')].map((r) => r.querySelector('strong').textContent)
  const row = (text) => [...document.querySelectorAll('.list-row.contact')].find((r) => r.textContent.includes(text))
  const panel = () => $('aside.person')
  const toast = () => $('.toast')?.textContent
  const card = () => panel()?.querySelector('.person-unsaved')
  const button = (label) => [...(card()?.querySelectorAll('button') ?? [])].find((b) => b.textContent.includes(label))
  const key = (label, k = label.toLowerCase(), mods = {}) => press(label, () => keydown(document.body, k, mods))
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}; People lists ${rows().join(' | ')}`)
  }

  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await key('G')
  await key('P')
  await until('People with the address book', () => rows().includes('Mara Köhler') && row('Tom Becker'), 60000)
  await sleep(1200)
  seen.push(`people: ${rows().join(' | ')}`)

  await click(row('Tom Becker'))
  await until('Tom’s card', () => button('Save'))
  await sleep(800)
  seen.push(`card: ${card().textContent}`)
  await say('Someone not among your contacts: Save', 1600)
  await click(button('Save'))
  await until('the editor', () => $('.contact-edit input'))
  await sleep(1000)
  seen.push(`editor: ${[...document.querySelectorAll('.contact-edit input')].slice(0, 3).map((i) => i.value).join(' / ')}`)
  await say('Saved, their contact opens to fill in', 1800)
  const organisation = [...document.querySelectorAll('.contact-edit label')].find((l) => l.textContent.startsWith('Organisation'))?.querySelector('input')
  await typeIn(organisation, 'Becker Legal', 70)
  await sleep(500)
  await press('⌘↵', () => organisation.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true })))
  await until('saved', () => !$('.contact-edit'), 30000)
  await sleep(1500)
  seen.push(`after editing: ${panel().querySelector('h2').textContent} · ${panel().textContent.includes('Becker Legal') ? 'Becker Legal shown' : 'no organisation'} / ${toast()}`)

  await click(row('Anna S.'))
  await until('the stray address’s card', () => button('Add to contact'))
  await sleep(800)
  await say('An address of someone saved: Add to contact…', 1800)
  await click(button('Add to contact'))
  await until('the palette', () => $('.palette input'))
  seen.push(`palette: ${$('.palette input').placeholder}`)
  await typeIn($('.palette input'), 'anna', 90)
  await sleep(600)
  await press('↵', () => keyHere('Enter'))
  await until('one Anna', () => !row('Anna S.'), 30000)
  await sleep(1800)
  seen.push(`added: ${rows().join(' | ')} / ${toast()}`)
  return seen
}
