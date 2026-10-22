// The top bar's buttons, a size up, with what's done most first: Done, Delete, Snooze, Star, Read, then the rest.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const buttons = () =>
    [...document.querySelectorAll('.top .actions > button, .top .actions > .group > button, .top .actions > .divider, .top .actions > .group > .divider')]
      .map((b) => (b.classList.contains('divider') ? '|' : b.getAttribute('aria-label')))
      .join(' ')
  const size = () => {
    const b = $('.top .icon').getBoundingClientRect()
    return `${b.width}×${b.height}`
  }

  await say('The top bar over the list: Done, Delete, Snooze, Star, Read first', 2600)
  seen.push(`list: ${buttons()} (buttons ${size()})`)
  await say('Moving, labelling and spam after the divider', 2200)
  await click(row(/./))
  await sleep(1000)
  seen.push(`reading: ${buttons()}`)
  await say('Reading a conversation: the same order, then the replies', 2800)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)
  return seen
}
