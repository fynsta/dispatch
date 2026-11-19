// The contacts Google and Outlook accounts come with, listed first in ⌘K → Address books: Google's, allowed at sign-in, with
// how many addresses; Outlook's not allowed yet, so Allow signs in to Microsoft again for them, and they are read. Run
// with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, consent }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.address-books .source-row')].map((r) => r.innerText.replace(/\s+/g, ' ').trim())
  const button = (text) => [...document.querySelectorAll('.address-books button')].find((b) => b.textContent.trim().startsWith(text))
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 1)
  await sleep(1200)

  await say('⌘K → Address books', 1000)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until('the palette', () => $('.palette input'))
  await typeIn($('.palette input'), 'address books', 60)
  await sleep(400)
  await press('↵', () => keyHere('Enter'))
  await until('the accounts’ contacts', () => rows().length === 2 && /addresses/.test(rows()[0]))
  await sleep(1000)
  seen.push(...rows().map((r) => `row: ${r}`))
  await say('Your Google and Outlook contacts come with their accounts', 2000)
  await say('Outlook’s aren’t allowed yet: Allow signs in for them', 1400)
  await click(button('Allow'))
  await until('the sign-in', () => button('Sign in to Microsoft again'))
  await sleep(600)
  await click(button('Sign in to Microsoft again'))
  const asked = await consent()
  seen.push(`consent: ${asked.provider} ${asked.email} asked for ${asked.scopes.join(', ')}`)
  await until('Outlook’s contacts read', () => /Outlook contacts.*addresses/.test(rows()[1] ?? ''), 30000)
  await sleep(1000)
  seen.push(`after: ${rows()[1]}`)
  await say('Read, and in People with the rest', 2000)
  await say('', 400)
  return seen
}
