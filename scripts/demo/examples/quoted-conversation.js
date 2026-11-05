// A reply that brings the user into a conversation they weren't in shows the mails it quotes as messages of their own,
// and one of them is answered directly.
async ({ sleep, $, say, press, keyHere, click, top, typeIn }) => {
  const seen = []
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  const messages = () => [...document.querySelectorAll('.conversation .reader-message')]
  const line = (el) => el.innerText.replace(/\s+/g, ' ').trim()
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2)
  await sleep(1000)
  await say('Ben added Mila to a conversation she wasn’t in', 2000)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('Workshop')))
  await until('the quoted messages', () => messages().length === 3)
  await sleep(1200)
  seen.push(`conversation: ${messages().map((m) => `${m.classList.contains('is-quoted') ? 'quoted' : 'received'} ${line(m).slice(0, 90)}`).join(' | ')}`)
  await say('Clara’s and Tom’s mails, quoted in Ben’s reply, show as messages of their own', 3000)
  await click(messages()[1])
  await until('Tom’s message', () => messages()[1].querySelector('.meta'))
  await sleep(1500)
  seen.push(`heading: ${line($('.quoted-run-head'))}`, `Tom’s: ${line(messages()[1].querySelector('.meta'))}`)
  await say('Each says who it went to, and when', 2400)
  await say('Reply all answers Tom’s mail itself', 1600)
  await click(messages()[1].querySelector('[aria-label="Reply all to this message"]'))
  await until('the composer', () => $('.composer'))
  await sleep(1200)
  seen.push(`reply: ${line($('.composer')).slice(0, 120)}`)
  await typeIn(top(), 'Ich bringe die Unterlagen am Donnerstag mit.', 45)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(6500)
  await say('')
  return seen
}
