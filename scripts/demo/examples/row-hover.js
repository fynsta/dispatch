// Hovering a conversation: its buttons take the place of everything at the row's end, the Star button's star where
// the row's star was, and the line keeps its width, so the page it points to stays clear of the buttons.
async ({ $, say, pointAt, row }) => {
  const seen = []
  const x = (el) => {
    const r = el?.getBoundingClientRect()
    return r?.width ? Math.round(r.left + r.width / 2) : null
  }
  const state = (r) => {
    const star = x(r.querySelector('.row-end .star')) ?? x(r.querySelector('.quick .star'))
    const action = r.querySelector('.row-action')?.getBoundingClientRect()
    const quick = r.querySelector('.quick').getBoundingClientRect()
    const gap = action && quick.width ? `, page link ${Math.round(quick.left - action.right)}px before the buttons` : ''
    return `star at ${star}, line ${Math.round(r.querySelector('.line').getBoundingClientRect().width)} wide${gap}`
  }

  await say(`Hovering a row (${$('.list.roomy') ? 'comfortable' : 'compact'})`, 1600)
  for (const subject of [/Run failed/, /Offsite/, /Slides/]) {
    const r = row(subject)
    seen.push(`${subject} before: ${state(r)}`)
    await pointAt(r.querySelector('.subject'), 1400)
    seen.push(`${subject} hovered: ${state(r)}`)
  }
  await say('The page link stays clickable beside the buttons', 1600)
  await pointAt(row(/Run failed/).querySelector('.row-action'), 1600)
  await pointAt(null)
  return seen
}
