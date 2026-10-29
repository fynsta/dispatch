// A Gmail account sends through Gmail's API, over HTTPS: a reply goes into its conversation, and Gmail files the copy in
// Sent, where it shows in the conversation. Run with PROVIDERS=1, against the Gmail stand-in in scripts/demo/providers/,
// whose log in backend.log (KEEP=1) says what Gmail's API was given.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row, top }) => {
  const seen = []
  const messages = () => [...document.querySelectorAll('.conversation .reader-message')].map((m) => `${m.querySelector('strong')?.textContent}:${m.classList.contains('is-sending') ? 'sending' : 'message'}`).join(', ')
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await say('Anna asks about Thursday, in a Gmail account', 2000)
  await click(row(/Northwind kickoff/))
  await until('the conversation', () => $('.conversation .reader-message'))
  await sleep(800)
  seen.push(`opened: ${messages()}`)

  await say('Reply with R')
  await press('R', () => keydown(document.body, 'r'))
  await until('the composer', () => $('.composer'))
  await sleep(600)
  await typeIn(top(), 'Sure, I’ll bring the brief. See you Thursday!', 40)
  await say('⌘↵ sends it through Gmail’s API, over HTTPS rather than SMTP')
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sleep(700)
  seen.push(`after ⌘↵: composer ${$('.composer') ? 'open' : 'closed'}; ${messages()}`)
  await say('A network that blocks mail’s ports lets it through', 3000)
  await sleep(3500)
  await until('the reply from Sent', () => messages().endsWith('Me:message') && document.querySelectorAll('.conversation .reader-message').length === 2)
  await sleep(800)
  seen.push(`once sent: ${messages()}; last says “${[...document.querySelectorAll('.conversation .reader-message')].at(-1)?.textContent.match(/Sure, I.ll bring the brief/)?.[0]}”`)
  await say('Gmail filed it in Sent, in the same conversation', 2600)
  return seen
}
