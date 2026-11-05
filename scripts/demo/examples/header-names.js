// A reply from Outlook whose header names people as its address book had them ("Weber, Clara", "An: 'Mila Krause'",
// an address in quotes) shows them as a person would write them, the user as "me" and a saved contact by the name saved;
// the earlier mail Outlook quotes below its Cc line folds away.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const lines = () => [...document.querySelectorAll('.reader-message .recipients-line')].map((l) => l.textContent.replace(/\s+/g, ' ').trim())
  const shown = () => $('.reader-message iframe.mail')?.contentDocument?.body?.innerText.replace(/\s+/g, ' ').trim() ?? ''
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2)
  await sleep(1200)
  seen.push(`list: ${[...document.querySelectorAll('.list-row')].map((r) => r.innerText.split('\n')[0]).join(' | ')}`)
  await say('Outlook wrote “Weber, Clara”: she shows as Clara Weber', 1800)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('Rechnung')))
  await until('the cc line', () => lines().some((l) => l.startsWith('cc ')))
  await until('the body', () => shown().length > 0)
  await sleep(800)
  await press('⇧R', () => keydown(document.body, 'R', { shiftKey: true }))
  await sleep(900)
  seen.push(`header: ${lines().join(' / ')}`)
  await say('Tom by the name saved for him, the user as me, Cc first name first', 2600)
  seen.push(`body: ${shown()}`)
  await say('The mail Outlook quoted below folds away', 1800)
  await say('… and is there when asked for', 300)
  await click($('.reader-message button.trimmed'))
  await sleep(1500)
  seen.push(`unfolded: ${shown().includes('Gesendet:') ? 'shows the quoted header' : 'no quoted header'}`)
  await say('')
  return seen
}
