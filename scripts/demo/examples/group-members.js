// Who is in a Microsoft group: its person panel offers to sign in again for it, which an organisation's admin approves,
// and then lists who is in it and that you are. Run with PROVIDERS=1.
async ({ sleep, $, say, click, consent }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const button = (text) => [...document.querySelectorAll('aside.person button')].find((b) => b.textContent.trim() === text)
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => subjects().length >= 2)
  await sleep(1000)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('Offsite')))
  await until('the reader', () => $('.reader-message .reader-who .person-name'))
  await sleep(1000)
  await say('A click on the group in the message shows it in the panel', 2000)
  await click([...document.querySelectorAll('.reader-message .reader-who .person-name')].find((b) => b.textContent === 'Team'))
  await until('Team in the panel', () => $('aside.person h2')?.textContent === 'Team' && button('Sign in to Microsoft again'))
  await sleep(1600)
  seen.push(`before: ${$('aside.person .person-facts')?.innerText.replace(/\s+/g, ' ')}`)
  await say('Who is in it, only an admin can let Dispatch see: it offers to ask', 2400)
  await click(button('Sign in to Microsoft again'))
  const asked = await consent()
  seen.push(`consent asked for: ${asked.scopes.join(', ')}`)
  await until('the members', () => $('aside.person .entry.member'), 30000)
  await sleep(2000)
  seen.push(`after: ${$('aside.person .person-facts')?.innerText.replace(/\s+/g, ' ')}`)
  seen.push(`in it: ${[...document.querySelectorAll('aside.person .entry.member .title')].map((e) => e.textContent).join(' | ')}`)
  await say('Once allowed, who is in it, and that you are', 2200)
  return seen
}
