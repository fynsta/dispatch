// What a saved contact holds besides: Anna's numbers, address, birthday, website and note in the person panel; Edit
// contact adds a number and a birthday to Jonas, written to Google; People by birthday; and the Birthdays calendar, one
// for every account, Grandma's without an address too, and Google's own birthday events left out. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, pointAt, setValue }) => {
  const seen = []
  const shown = () => $('aside.person h2')?.textContent ?? 'nobody'
  const facts = () => [...document.querySelectorAll('aside.person .person-facts > div')].map((d) => d.innerText.replace(/\s+/g, ' ').trim())
  const rows = () => [...document.querySelectorAll('.list-row.contact')].map((r) => `${r.querySelector('strong').textContent} ${r.querySelector('.date')?.textContent}`)
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const key = (label, k = label.toLowerCase(), mods = {}) => press(label, () => keydown(document.body, k, mods))
  const byLabel = (label, i = 0) => [...document.querySelectorAll(`[aria-label="${label}"]`)][i]
  const choose = async (select, value) => {
    await pointAt(select, 400)
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await sleep(500)
  }
  // The backend keeps real time while the page runs faster: wait for what it does by what shows.
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2)
  await sleep(1200)

  await say('Anna is a saved contact', 1400)
  await click([...document.querySelectorAll('.list-row')].find((r) => r.textContent.includes('New logo drafts')))
  await until('Anna’s details', () => shown() === 'Anna Weber' && $('aside.person .person-note'))
  await sleep(800)
  seen.push(`Anna's panel: ${facts().join(' | ')}`)
  await say('Her numbers, address, birthday, website and note show beside her mail', 2600)
  await pointAt($('aside.person .person-lines button[title="Copy number"]'))
  await say('A click copies a number', 1400)
  await click($('aside.person .person-lines button[title="Copy number"]'))
  await until('the copied toast', () => toast().startsWith('Copied'))
  seen.push(`toast: ${toast()}`)
  await sleep(900)
  await pointAt($('aside.person .person-place'))
  await say('…and an address opens in Maps', 1600)
  await pointAt(null)

  await say('G P: People', 1000)
  await key('G')
  await key('P')
  await until('People', () => rows().length >= 2)
  await sleep(600)
  await click([...document.querySelectorAll('.list-row.contact')].find((r) => r.textContent.includes('Jonas Becker')))
  await until('Jonas', () => shown() === 'Jonas Becker')
  await sleep(800)
  await say('E edits Jonas, who has only his address so far', 1600)
  await key('E')
  await until('the editor', () => $('.contact-edit'))
  await sleep(700)
  await click($('.contact-details-add'))
  await sleep(300)
  await typeIn(byLabel('Phone number'), '+49 151 4455667', 60)
  await sleep(400)
  await say('A birthday, without the year where you don’t know it', 1800)
  await click(byLabel('Day'))
  await typeIn(byLabel('Day'), '9', 80)
  await choose(byLabel('Month'), '11')
  await sleep(600)
  seen.push(`editor: number ${byLabel('Phone number').value}, birthday ${byLabel('Day').value}.${byLabel('Month').value}.${byLabel('Year, if known').value || '—'}`)
  await say('⌘↵ saves it to his Google contact', 1600)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await until('the editor closing', () => !$('.contact-edit'))
  await until('his birthday in the panel', () => facts().some((f) => f.includes('November')))
  await sleep(900)
  seen.push(`Jonas's panel: ${facts().join(' | ')}`)

  await say('⇧⌘4: People by their next birthday', 1800)
  await key('⇧⌘4', '4', { metaKey: true, shiftKey: true, code: 'Digit4' })
  await until('the birthdays', () => $('.section-head-heading')?.textContent.startsWith('Birthdays'))
  await sleep(1400)
  seen.push(`by birthday: ${rows().join(', ')}`)

  await say('G C: their birthdays are a calendar of their own', 1800)
  await key('G')
  await key('C')
  await until('the Birthdays calendar', () => [...document.querySelectorAll('.sidebar button')].some((b) => b.textContent.trim() === 'Birthdays'))
  await key('M')
  await sleep(1500)
  const days = () => [...document.querySelectorAll('.calendar .event, .month-event, [data-event]')].map((e) => e.textContent.trim()).filter(Boolean)
  seen.push(`month: ${days().join(', ')}`)
  await say('One for every account, Grandma’s without an address too, and none twice', 2600)
  const anna = [...document.querySelectorAll('button, [role=button]')].find((b) => b.textContent.trim().startsWith('Anna Weber'))
  if (anna) {
    await click(anna)
    await until('the birthday', () => $('.event-detail .event-facts'))
    await sleep(900)
    seen.push(`event: ${$('.event-detail').innerText.replace(/\s+/g, ' ').slice(0, 160)}`)
    await say('How old she turns, and her name leads to her in People', 2200)
  }
  await say('')
  return seen
}
