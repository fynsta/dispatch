// People with a head like the calendar's and Tasks': the title with how many, the field that finds someone, All or only
// the saved contacts (Google's and Outlook's), and the address books' settings beside them.
async ({ sleep, until, $, say, press, keydown, typeIn, click, shot }) => {
  const seen = []
  const contacts = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const head = () => $('.contacts-head h1')?.textContent
  const button = (name) => [...document.querySelectorAll('.contacts-head button')].find((b) => b.textContent === name || b.getAttribute('aria-label') === name)
  await until('the list', () => $('.list-row'), 10000).catch(() => null)
  await sleep(5000)

  await say('People, with G P', 1200)
  await press('G', () => keydown(document.body, 'g'))
  await press('P', () => keydown(document.body, 'p'))
  await until('the contacts', () => contacts().length >= 5, 15000).catch(() => null)
  await sleep(800)
  seen.push(`head: ${head()}; contacts: ${contacts().join(', ')}`)
  seen.push(`toolbar buttons: ${[...document.querySelectorAll('.toolbar .actions button')].map((b) => b.getAttribute('aria-label')).join(', ') || 'none'}`)
  await shot?.('people')
  await say('A head like the calendar’s and Tasks’', 2200)

  await say('Saved: only the contacts in Google, Outlook and address books')
  await click(button('Saved'))
  await sleep(1500)
  seen.push(`saved: ${head()}; ${contacts().join(', ')}`)
  await say('All: everyone you write to too')
  await click(button('All'))
  await sleep(1200)
  seen.push(`all: ${contacts().join(', ')}`)

  await say('/ finds someone')
  await press('/', () => keydown(document.body, '/'))
  await typeIn($('.contacts-find input'), 'north', 100)
  await sleep(1200)
  seen.push(`"north": ${head()}; ${contacts().join(', ')}`)
  await say('The button beside opens the address books')
  await click(button('Manage address books'))
  await sleep(2000)
  seen.push(`sheet: ${$('.address-books') ? 'open' : 'closed'}: ${$('.address-books')?.textContent.slice(0, 160)}`)
  return seen
}
