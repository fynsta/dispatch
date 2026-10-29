// A conversation read from a search: the toolbar leaves out what doesn't fit beside the search field, in turns, and ×
// closes the search without closing the conversation, which goes back to the inbox once left.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click }) => {
  const seen = []
  const header = () => $('header.top')
  const shown = () =>
    [...header().querySelectorAll('button')].filter((b) => b.offsetParent && b.getAttribute('aria-label')).map((b) => b.getAttribute('aria-label'))
  const state = () => `crowded ${header().dataset.crowded}, search field ${$('.search-field input') ? 'open' : 'closed'}, ${$('.reader') ? 'reading' : 'list'}`

  await say('Searching, then opening what it found', 1600)
  await press('/', () => keydown(document.body, '/'))
  await sleep(400)
  await typeIn($('.search-field input'), 'numbers')
  await press('↵', () => keyHere('Enter'))
  await sleep(1500)
  await press('↵', () => keydown(document.body, 'Enter'))
  await sleep(1500)
  seen.push(`reading with search: ${state()}; buttons: ${shown().join(', ')}`)
  await say('The toolbar leaves out what doesn’t fit beside the search field', 2600)

  await say('× closes the search, and the conversation stays open', 1400)
  await click($('.search-field button[title^="Close"]'))
  await sleep(1200)
  seen.push(`after ×: ${state()}; buttons: ${shown().join(', ')}`)
  await say('With the field gone, what it left out comes back', 2400)

  await say('Going back lands in the inbox, not the search', 1400)
  await press('U', () => keydown(document.body, 'u'))
  await sleep(1500)
  seen.push(`after U: ${state()}; rows: ${[...document.querySelectorAll('.list .list-row .subject')].map((s) => s.textContent).join(' | ')}`)
  await sleep(1500)
  await say('')
  return seen
}
