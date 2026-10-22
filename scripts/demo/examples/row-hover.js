// Hovering a conversation: its buttons take the place of everything at the row's end (star, date), and the page it
// points to stays clear of them, to be clicked.
async ({ sleep, $, say, pointAt, row }) => {
  const seen = []
  const ends = (r) => {
    const quick = r.querySelector('.quick').getBoundingClientRect()
    const shown = [...r.querySelectorAll(':scope > .tags, :scope > .has-task, :scope > .star, :scope > .date')].filter((el) => el.getBoundingClientRect().width > 0)
    const action = r.querySelector('.row-action')?.getBoundingClientRect()
    return `${shown.length} of star/date shown, buttons ${quick.width > 0 ? 'shown' : 'hidden'}${action ? `, page link ends ${Math.round(quick.left - action.right)}px before the buttons` : ''}`
  }

  await say(`Hovering a row (${$('.list.roomy') ? 'comfortable' : 'compact'})`, 1600)
  for (const subject of [/Run failed/, /Offsite/, /Slides/]) {
    const r = row(subject)
    seen.push(`before, ${subject}: ${ends(r)}`)
    await pointAt(r.querySelector('.subject'), 1400)
    seen.push(`hovered, ${subject}: ${ends(r)}`)
  }
  await say('The page link stays clickable beside the buttons', 1600)
  await pointAt(row(/Run failed/).querySelector('.row-action'), 1600)
  seen.push(`hovering the link: ${ends(row(/Run failed/))}`)
  await pointAt(null)
  return seen
}
