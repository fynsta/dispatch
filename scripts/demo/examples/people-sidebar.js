async ({ sleep, until, $, say, press, keydown, typeIn, click, shot }) => {
  const seen = []
  const contacts = () => [...document.querySelectorAll('.list-row.contact strong')].map((s) => s.textContent)
  const head = () => $('.section-head-heading')?.textContent
  const sidebarItem = (name) => [...document.querySelectorAll('nav .item')].find((b) => b.textContent.startsWith(name))
  await until('the list', () => $('.list-row'), 10000).catch(() => null)
  await sleep(5000)

  await say('People, with G P', 1200)
  await press('G', () => keydown(document.body, 'g'))
  await press('P', () => keydown(document.body, 'p'))
  await until('the contacts', () => contacts().length >= 5, 15000).catch(() => null)
  await sleep(800)
  seen.push(`head: ${head()}; contacts: ${contacts().join(', ')}`)
  seen.push(`sidebar: ${[...document.querySelectorAll('nav .item')].map((b) => b.textContent.trim()).join(', ')}`)
  await shot?.('people')
  await say('Everyone you write to, and the views of them in the sidebar', 2200)

  await say('Saved: only the contacts in Google, Outlook and address books')
  await click(sidebarItem('Saved'))
  await until('Saved', () => head()?.startsWith('Saved'))
  await sleep(1500)
  seen.push(`saved: ${head()}; ${contacts().join(', ')}`)
  await say('Everyone: everyone you write to too')
  await click(sidebarItem('Everyone'))
  await until('Everyone', () => head()?.startsWith('People'))
  await sleep(1200)
  seen.push(`all: ${contacts().join(', ')}`)

  await say('The link below opens the address books')
  await click(sidebarItem('Manage address books'))
  await until('the sheet', () => $('.address-books'))
  await sleep(2000)
  seen.push(`sheet: ${$('.address-books')?.textContent.slice(0, 160)}`)
  return seen
}
