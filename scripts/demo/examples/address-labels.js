// A label for one of a contact's addresses: Prestige writes from info@ and buchhaltung@; Edit contact labels the second
// Buchhaltung, written to Outlook, and from then on mail, the person panel and the suggestions in To name it
// "Prestige - Buchhaltung". Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, pointAt }) => {
  const seen = []
  const shown = () => $('aside.person h2')?.textContent ?? 'nobody'
  const senders = () => [...document.querySelectorAll('.list-row .sender')].map((s) => s.textContent.trim())
  const key = (label, k = label.toLowerCase(), mods = {}) => press(label, () => keydown(document.body, k, mods))
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2)
  await sleep(2500)
  seen.push(`inbox before: ${senders().join(', ')}`)
  await say('Prestige writes from two addresses, both saved on one contact', 2200)

  await say('G P: People', 1000)
  await key('G')
  await key('P')
  await until('People', () => document.querySelector('.list-row.contact'))
  await sleep(600)
  await click([...document.querySelectorAll('.list-row.contact')].find((r) => r.textContent.includes('Prestige')))
  await until('Prestige in the panel', () => shown() === 'Prestige' && $('aside.person .person-lines'))
  await sleep(800)
  await say('E edits the contact', 1400)
  await key('E')
  await until('the editor', () => $('.contact-edit'))
  await sleep(700)
  const label = $('[aria-label="Label of buchhaltung@prestige.test"]')
  await say('Each address can have a label', 1600)
  await click(label)
  await typeIn(label, 'Buchhaltung', 90)
  await sleep(500)
  seen.push(`labels typed: ${[...document.querySelectorAll('.contact-edit-label')].map((i) => `${i.getAttribute('aria-label')}=${i.value || '—'}`).join(', ')}`)
  await say('⌘↵ saves it to the Outlook contact', 1600)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await until('the editor closing', () => !$('.contact-edit'))
  await until('the label in the panel', () => shown() === 'Prestige - Buchhaltung', 30000)
  await sleep(600)
  seen.push(`panel: ${shown()} | ${[...document.querySelectorAll('aside.person .person-lines button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()).join(' | ')}`)
  await say('The panel names them by the address shown', 2000)
  await pointAt($('aside.person .person-line-label'))
  await sleep(1200)
  await pointAt(null)

  await say('G I: the inbox', 1000)
  await key('G')
  await key('I')
  await until('the list naming the label', () => senders().includes('Prestige - Buchhaltung'), 30000)
  await sleep(600)
  seen.push(`inbox after: ${senders().join(', ')}`)
  await say('So does the list', 1800)

  await say('…and To, as you type', 1200)
  await key('C')
  await until('the composer', () => $('.composer .address input'))
  await sleep(600)
  await typeIn($('.composer .address input'), 'pres', 140)
  await until('the suggestions', () => [...document.querySelectorAll('.suggestion')].some((s) => s.textContent.includes('Buchhaltung')))
  await sleep(1800)
  seen.push(`suggested for "pres": ${[...document.querySelectorAll('.suggestion')].map((s) => s.textContent).join(', ')}`)
  await say('', 600)
  return seen
}
