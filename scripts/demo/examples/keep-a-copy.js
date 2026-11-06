// Keep a copy: Anna is saved in Gmail, and her mail also comes to the Outlook account, which has no contact for her.
// Her panel in People offers a copy there; kept, the two are linked and kept in sync. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const row = (name) => [...document.querySelectorAll('.list-row.contact')].find((r) => r.querySelector('strong')?.textContent === name)
  const panel = () => $('aside.person')
  const offer = () => panel()?.querySelector('.person-offer')
  const toast = () => $('.toast')?.textContent
  const key = (label, k = label.toLowerCase(), mods = {}) => press(label, () => keydown(document.body, k, mods))
  async function until(what, ready, ms = 40000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}; People lists ${rows().join(' | ')}`)
  }

  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2)
  await key('G')
  await key('P')
  await until('Anna and Lena', () => row('Anna Schmidt') && row('Lena Vogel'))
  await click(row('Lena Vogel'))
  await until('Lena’s panel', () => panel()?.querySelector('.person-saved-in'))
  await sleep(1200)
  seen.push(`Lena: ${offer() ? offer().textContent : 'no offer'} · ${panel().querySelector('.person-saved-in').textContent}`)
  await say('Lena writes only to Gmail, where she is saved', 1800)

  await click(row('Anna Schmidt'))
  await until('Anna’s offer', () => offer())
  await sleep(1000)
  seen.push(`Anna: ${offer().querySelector('span').textContent}`)
  await say('Anna is saved in Gmail, but writes to your LAUNCH account too', 2400)
  await click([...offer().querySelectorAll('button')].find((b) => b.textContent.includes('Keep a copy')))
  await until('the copy', () => !offer())
  await sleep(600)
  seen.push(`kept: ${toast()}`)
  await say('A copy in Outlook, kept in sync with Gmail’s', 2200)
  await until('synced with', () => panel()?.querySelector('.person-saved-in')?.textContent.includes('northwind'), 90000)
  await sleep(1500)
  seen.push(`saved in: ${panel().querySelector('.person-saved-in').textContent}`)
  return seen
}
