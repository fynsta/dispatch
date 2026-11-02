// Merge duplicate contacts: Anna and Jonas are each saved twice in a CardDAV address book (Radicale). ⌘K finds them; the
// sheet keeps the fullest, shows what the merge leaves, and ↵ merges. Z takes Jonas's merge back while it waits, and it
// is merged again; once done, Radicale holds one card for each. Mara and the reception share a number but are two people.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, pointAt }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row.contact')].map((r) => `${r.querySelector('strong').textContent}${r.querySelector('.contact-more-addresses')?.textContent ?? ''}`)
  const sheet = () => $('.contact-merge')
  const group = () => [...document.querySelectorAll('.contact-merge-row')].map((r) => `${r.classList.contains('contact-merge-kept') ? '[kept] ' : ''}${r.querySelector('strong').textContent}`)
  const result = () => $('.contact-merge-result')?.innerText.replace(/\s+/g, ' ').trim()
  const toast = () => $('.toast')?.textContent ?? ''
  const key = (label, k = label.toLowerCase(), mods = {}) => press(label, () => keydown(document.body, k, mods))
  const here = (label, k) => press(label, () => keyHere(k))
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  async function openSheet() {
    await key('⌘K', 'k', { metaKey: true })
    await until('the palette', () => $('.palette input'))
    await typeIn($('.palette input'), 'duplicate', 60)
    await sleep(500)
    await here('↵', 'Enter')
    await until('the sheet', () => sheet() && (group().length || sheet().querySelector('.empty-art, [class*=empty]')))
  }

  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await key('G')
  await key('P')
  await until('People with the address book', () => rows().some((r) => r.startsWith('Ingrid')), 60000)
  await sleep(1200)
  seen.push(`people before: ${rows().join(' | ')}`)
  await say('Anna is saved twice, with two different addresses', 2400)
  await pointAt([...document.querySelectorAll('.sidebar .item')].find((b) => b.textContent.includes('Duplicate contacts')))
  await say('Duplicate contacts, in the sidebar or ⌘K', 1800)
  await pointAt(null)

  await openSheet()
  await sleep(1200)
  seen.push(`first: ${group().join(' / ')} → ${result()}`)
  await say('One number, two cards: the fuller is kept, the other merged into it', 2800)
  await say('Below: the contact as the merge leaves it', 2200)
  await here('↓', 'ArrowDown')
  await sleep(900)
  seen.push(`↓ keeps: ${group().find((g) => g.startsWith('[kept]'))}`)
  await here('↑', 'ArrowUp')
  await sleep(700)
  await say('↵ merges', 1000)
  await here('↵', 'Enter')
  await until('Jonas next', () => group().some((g) => g.includes('Jonas')))
  seen.push(`toast: ${toast()}`)
  await sleep(1200)
  seen.push(`second: ${group().join(' / ')} → ${result()}`)
  await say('Jonas: one address, two cards', 1800)
  await here('↵', 'Enter')
  await until('all merged', () => !group().length)
  await sleep(1000)
  seen.push(`then: ${sheet()?.innerText.replace(/\s+/g, ' ')}`)
  await say('Mara and the reception share a number, but not a name: they stay apart', 2800)
  await here('Esc', 'Escape')
  await until('the sheet closed', () => !sheet())

  await say('Z takes the last merge back while it waits', 1800)
  await key('Z')
  await until('undone', () => toast().includes('Undone'))
  seen.push(`undo: ${toast()}`)
  await sleep(800)
  await openSheet()
  await sleep(900)
  seen.push(`after undo: ${group().join(' / ')}`)
  await say('Jonas is back to merge again', 1600)
  await here('↵', 'Enter')
  await until('merged again', () => !group().length)
  await here('Esc', 'Escape')

  await say('A few seconds on, the address book has it', 1800)
  await until('one Anna in People', () => rows().filter((r) => r.startsWith('Anna')).length === 1 && rows().some((r) => r.startsWith('Anna Schmidt+1')), 40000)
  await sleep(1500)
  seen.push(`people after: ${rows().join(' | ')}`)
  await openSheet()
  await sleep(1000)
  seen.push(`sheet after: ${sheet()?.innerText.replace(/\s+/g, ' ')}`)
  await say('No contact is saved twice now', 1800)
  await here('Esc', 'Escape')
  return seen
}
