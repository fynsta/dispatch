async ({ sleep, $, say, press, keydown, compose }) => {
  const seen = []
  const hints = () => {
    const bar = $('.hints').getBoundingClientRect()
    const items = [...document.querySelectorAll('.hints > *')]
    const shown = items.filter((i) => i.getBoundingClientRect().top < bar.bottom)
    const cut = shown.filter((i) => i.getBoundingClientRect().right > bar.right)
    return `${shown.length} of ${items.length} hints shown, ${cut.length} cut off`
  }

  await say('The hints under the list lose whole ones when the window is narrow', 1800)
  await say('')
  await sleep(1800)
  seen.push(`inbox: ${hints()}`)
  await press('G', () => keydown(document.body, 'g'))
  await press('P', () => keydown(document.body, 'p'))
  await sleep(1200)
  await say('People leaves out an address that has no room, rather than a letter of it', 2200)
  const addresses = [...document.querySelectorAll('.list-row.contact .contact-who span')].filter((s) => s.offsetParent !== null)
  seen.push(`people: ${hints()}, ${addresses.length} addresses shown`)
  await press('G', () => keydown(document.body, 'g'))
  await compose()
  await sleep(1200)
  await say('The calendar opens with its first hour’s label whole', 2200)
  const label = $('.hours span:nth-child(8)')
  const grid = $('.week-grid').getBoundingClientRect()
  seen.push(`calendar: ${hints()}, ${label.textContent} label ${label.getBoundingClientRect().top >= grid.top ? 'whole' : 'cut off'}`)
  await sleep(800)
  await say('')
  return seen
}
