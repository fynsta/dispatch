// A group known from mail alone, as a Google Group is: mail from several people that came to you through one address
// says "to Hiking", the address is suggested as a group, and ⇧L answers it.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, field }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const options = () => [...document.querySelectorAll('.suggestion')].map((o) => o.textContent)
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => subjects().length >= 3)
  // The copy of mail is made as the inbox shows; the groups it shows are asked for again once it is.
  await until('“to Hiking”', () => $('.list-row .to-group'), 60000)
  await sleep(1000)
  seen.push(`rows: ${[...document.querySelectorAll('.list-row')].map((r) => `${r.querySelector('.subject')?.textContent}${r.querySelector('.to-group') ? ` (${r.querySelector('.to-group').textContent})` : ''}`).join(' | ')}`)
  await say('Mail from several people through one address: a group, learnt from mail', 2400)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('the map')))
  await until('the panel', () => $('aside.person'))
  await click([...document.querySelectorAll('.reader-message .reader-who .person-name')].find((b) => b.textContent === 'Hiking'))
  await until('Hiking in the panel', () => $('aside.person h2')?.textContent === 'Hiking' && $('aside.person .person-facts'))
  await sleep(1800)
  seen.push(`panel: ${$('aside.person .person-facts').innerText.replace(/\s+/g, ' ')}`)
  await say('⇧L answers the group', 1600)
  await press('⇧L', () => keydown(document.body, 'L', { shiftKey: true }))
  await until('the composer', () => field('To'))
  await sleep(1200)
  seen.push(`⇧L to: ${field('To').value}`)
  await press('Esc', () => keyHere('Escape'))
  await sleep(800)
  await say('And it is suggested as a group', 1600)
  await press('C', () => keydown(document.body, 'c'))
  await until('a new message', () => field('To'))
  await typeIn(field('To'), 'hik')
  await until('the suggestion', () => options().length > 0)
  await sleep(1600)
  seen.push(`suggested: ${options().join(' | ')}`)
  return seen
}
