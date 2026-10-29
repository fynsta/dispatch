// New contact: in People, the button at the top and C both type someone new in, starting from what People was searched
// for, and save them to Outlook or Google, both of which allowed it before; People lists them, picked. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, typeIn, click, savedContacts }) => {
  const seen = []
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const key = (label, k = label.toLowerCase(), mods = {}) => press(label, () => keydown(document.body, k, mods))
  const sheet = () => $('form.new-contact')
  const input = (label) => [...sheet().querySelectorAll('label')].find((l) => l.firstElementChild?.textContent === label)?.querySelector('input, select')
  const names = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const picked = () => $('.list-row.contact[data-selected] strong')?.textContent
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  async function choose(select, text) {
    const option = [...select.options].find((o) => o.textContent.includes(text))
    await click(select)
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, option.value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await sleep(500)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await sleep(1000)

  await say('People: everyone you have mail with, and your contacts')
  await key('G', 'g')
  await key('P', 'p')
  await until('People', () => names().length >= 1)
  await sleep(1000)
  seen.push(`people: ${names().join(' | ')}; button: ${$('header button.compose').textContent}`)

  await say('Maria isn’t here yet')
  await key('/')
  await typeIn($('input[aria-label="Find someone"]'), 'Maria Lopez')
  await sleep(900)
  seen.push(`found: ${$('.contacts .empty, .contacts')?.textContent.includes('Nobody matches') ? 'nobody' : names().join(' | ')}`)

  await say('New contact, at the top, starts from her name')
  await click($('header button.compose'))
  await until('the sheet', () => sheet())
  await sleep(600)
  seen.push(`name filled in: ${input('Name').value}`)
  await typeIn(input('Address'), 'maria@lopez-design.test')
  await typeIn(input('Organisation'), 'Lopez Design')
  await say('Saved to Outlook')
  await choose(input('Save to'), 'mila@northwind.test')
  await click([...sheet().querySelectorAll('button')].find((b) => b.textContent.startsWith('Save')))
  await until('the saved toast', () => toast().startsWith('Saved Maria'))
  seen.push(`toast: ${toast()}`)
  await until('Maria picked', () => picked() === 'Maria Lopez')
  seen.push(`picked: ${picked()}; people: ${names().join(' | ')}`)
  await say('People lists her, picked', 1800)

  await say('C makes one too: Tom, to Google')
  await key('C', 'c')
  await until('the sheet', () => sheet())
  await sleep(500)
  await typeIn(input('Name'), 'Tom Becker')
  await typeIn(input('Address'), 'tom@becker-legal.test')
  await choose(input('Save to'), 'mila@gmail.com')
  await click([...sheet().querySelectorAll('button')].find((b) => b.textContent.startsWith('Save')))
  await until('the saved toast', () => toast().startsWith('Saved Tom'))
  seen.push(`toast: ${toast()}`)
  await until('Tom picked', () => picked() === 'Tom Becker')
  seen.push(`picked: ${picked()}; people: ${names().join(' | ')}`)
  await say('Saved in Google Contacts, and picked', 1800)

  seen.push(`saved at the providers: ${(await savedContacts()).map((c) => `${c.provider} ${c.account}: ${c.name} <${c.email}>${c.organization ? ` (${c.organization})` : ''}`).join('; ')}`)
  await say('')
  return seen
}
