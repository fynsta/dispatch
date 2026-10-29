// Group addresses: mail that came to you through a Microsoft 365 group says "to Team" in the list, the person panel
// says what the group is, ⇧L answers it, and the organisation's distribution lists are suggested in To, marked as what they are. Run with
// PROVIDERS=1.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, field }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const options = () => [...document.querySelectorAll('.suggestion')].map((o) => o.textContent)
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => subjects().length >= 2)
  await until('“to Team”', () => $('.list-row .to-group'))
  await sleep(1200)
  const row = [...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('Offsite'))
  seen.push(`row: ${row.querySelector('.to-group')?.textContent}`)
  await say('Mail that came through a group says which', 2000)

  await click(row)
  await until('the reader', () => $('aside.person .people'))
  await sleep(1200)
  await say('Its picture in the panel shows what it is', 1800)
  await click([...document.querySelectorAll('aside.person .people button')].find((b) => b.getAttribute('aria-label') === 'Team'))
  await until('the group in the panel', () => $('aside.person h2')?.textContent === 'Team' && $('aside.person .person-facts'))
  await sleep(2400)
  seen.push(`panel: ${$('aside.person .person-facts')?.innerText.replace(/\s+/g, ' ')}`)
  await say('⇧L answers the group', 1600)
  await press('⇧L', () => keydown(document.body, 'L', { shiftKey: true }))
  await until('the composer', () => field('To'))
  await sleep(1400)
  seen.push(`⇧L to: ${field('To').value}`)
  await press('Esc', () => keyHere('Escape'))
  await sleep(900)

  await say('The organisation’s lists are suggested as you type', 1800)
  await press('C', () => keydown(document.body, 'c'))
  await until('a new message', () => field('To'))
  await sleep(500)
  await typeIn(field('To'), 'all')
  await until('the suggestion', () => options().length > 0)
  await sleep(1600)
  seen.push(`suggested: ${options().join(' | ')}`)
  await press('↵', () => keydown(field('To'), 'Enter'))
  await sleep(1200)
  seen.push(`to: ${field('To').value}`)
  return seen
}
