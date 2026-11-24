async ({ sleep, $, say, press, keydown, compose }) => {
  const seen = []
  const search = $('.window-bar-search')
  await say('Search keeps its place in the bar, as an icon', 1800)
  seen.push(`inbox: search ${search && getComputedStyle($('.window-bar-search-label')).display === 'none' ? 'an icon' : 'a field'}`)
  await press('G', () => keydown(document.body, 'g'))
  await press('P', () => keydown(document.body, 'p'))
  await sleep(1200)
  await say('People leaves out an address that has no room, rather than a letter of it', 2200)
  const addresses = [...document.querySelectorAll('.list-row.contact .contact-who span')].filter((s) => s.offsetParent !== null)
  seen.push(`people: ${addresses.length} addresses shown`)
  await press('G', () => keydown(document.body, 'g'))
  await compose()
  await sleep(1200)
  await say('The calendar opens with its first hour’s label whole', 2200)
  const label = $('.hours span:nth-child(8)')
  const grid = $('.week-grid').getBoundingClientRect()
  seen.push(`calendar: ${label.textContent} label ${label.getBoundingClientRect().top >= grid.top ? 'whole' : 'cut off'}`)
  await sleep(800)
  await say('')
  return seen
}
