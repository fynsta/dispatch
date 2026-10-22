// The sidebar dragged down to its icons and out again, and a sash plain again once let go.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, drag, pointAt }) => {
  const seen = []
  const edge = () => $('[role=separator][aria-label="Resize the sidebar"]')
  const state = () => `sidebar ${$('.sidebar').offsetWidth}px${$('.sidebar.rail') ? ' (icons)' : ''}, edge “${edge().className}”`

  await say('Drag the sidebar narrower…', 1400)
  await drag(edge(), -60)
  seen.push(`narrower: ${state()}`)
  await sleep(600)
  await say('…and past its narrowest, it snaps to its icons')
  await drag(edge(), -90)
  seen.push(`snapped: ${state()}`)
  await say('Each icon is named on hover, with what is unread on it', 2400)
  await pointAt($('.sidebar .item[aria-current]'))
  seen.push(`hovered row: “${$('.sidebar .item[aria-current]').title}”, unread badge: ${$('.sidebar .item[aria-current] .count')?.textContent ?? 'none'}`)
  await sleep(1200)
  await say('Once let go, the edge is plain again', 1800)
  seen.push(`after letting go: ${state()}`)
  await say('Dragged out, it snaps back to full')
  await drag(edge(), 160)
  seen.push(`out again: ${state()}`)
  await sleep(1500)
  await say('')
  return seen
}
