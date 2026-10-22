// The person panel's edge: dragged into the conversation it stops where the conversation keeps its room; dragged hard
// to the right it hides, comes back while still held, and stays hidden once let go there, until I.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, drag }) => {
  const seen = []
  const edge = () => $('[role=separator][aria-label="Resize the person panel"]')
  const panel = () => $('aside.person')
  const state = () =>
    `panel ${panel() && panel().offsetWidth ? `${panel().offsetWidth}px` : 'hidden'}, conversation ${$('.reader')?.offsetWidth}px, dragging ${document.documentElement.dataset.dragging ?? 'no'}`

  await press('↵', () => keydown(document.body, 'Enter'))
  await sleep(1200)
  seen.push(`open: ${state()}`)
  await say('Dragged into the conversation, the panel stops where the conversation keeps its room', 1400)
  await drag(edge(), -600)
  seen.push(`dragged left: ${state()}`)
  await sleep(800)

  await say('Dragged hard to the right, it hides; still held, it comes back; let go there, it stays hidden', 300)
  await drag(edge(), [260, 0, 260])
  seen.push(`let go: ${state()}`)
  await say('I shows it again')
  await press('I', () => keydown(document.body, 'i'))
  await sleep(1200)
  seen.push(`after I: ${state()}`)
  await say('')
  return seen
}
