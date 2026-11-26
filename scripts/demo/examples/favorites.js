async ({ sleep, until, $, say, press, keydown, click, rightClick, menuItem, palette, row, shot }) => {
  const seen = []
  const favorites = () => [...document.querySelectorAll('.sidebar-favorites .item .name')].map((n) => n.textContent)
  const inGroup = (group, name) =>
    [...document.querySelectorAll('.sidebar-account')]
      .find((s) => s.querySelector('.account-head .name')?.textContent === group)
      ?.querySelectorAll('.item')
      .values()
      .find((b) => b.querySelector('.name')?.textContent === name)
  const title = () => $('.section-head h1, .section-head .title')?.textContent

  await say('Keep the places you use most at the top of the sidebar', 2200)
  await until('Projects', () => inGroup('mila@test.local', 'Projects'))
  await rightClick(inGroup('mila@test.local', 'Projects'))
  seen.push(`Projects' menu ends: ${[...document.querySelectorAll('.context-menu button')].slice(-2).map((b) => b.textContent)}`)
  await click(menuItem('Add to favorites'))
  await until('the favorite', () => favorites().length === 1)
  seen.push(`favorites: ${favorites()}`)
  await sleep(900)

  await say('Any row can be one, such as Sent across all accounts')
  await rightClick(inGroup('All accounts', 'Sent'))
  await click(menuItem('Add to favorites'))
  await until('two favorites', () => favorites().length === 2)
  seen.push(`favorites: ${favorites()}`)
  await sleep(900)

  await say('A saved search too, from ⌘K while it shows')
  await press('/', () => keydown(document.body, '/'))
  await palette('Invoices')
  await until('the search', () => row(/Invoice 2026-114/))
  await sleep(600)
  await palette('Add Invoices to favorites')
  await sleep(600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await until('three favorites', () => favorites().length === 3)
  seen.push(`favorites: ${favorites()}`)
  await sleep(900)
  await shot('favorites')

  await say('Click one to go there')
  await click(inGroup('Favorites', 'Projects'))
  await until('Projects', () => row(/Northwind kickoff/))
  seen.push(`showing Projects: ${Boolean(row(/Contract draft/))}`)
  await sleep(1200)
  await click(inGroup('Favorites', 'Invoices'))
  await until('the search', () => row(/Invoice 2026-114/))
  seen.push(`searching Invoices: ${Boolean(row(/Invoice 2026-114/))}`)
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)

  await say('Remove one from its menu')
  await rightClick(inGroup('Favorites', 'Sent'))
  await click(menuItem('Remove from favorites'))
  await until('two favorites', () => favorites().length === 2)
  seen.push(`favorites: ${favorites()}`)
  await sleep(1500)
  return seen
}
