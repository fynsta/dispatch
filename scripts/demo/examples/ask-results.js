async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, pointAt }) => {
  const seen = []
  const busy = (selector) => Boolean($(`${selector}[aria-busy]`))
  const sources = () => [...document.querySelectorAll('.ask-source')].map((s) => s.textContent.trim())

  await say('Ask your mail reads people too, and shows its searches as results', 2400)
  await press('⌘J', () => keydown(document.body, 'j', { metaKey: true }))
  await sleep(400)
  await typeIn($('.ask-mail input'), 'when does my lease end?', 45)
  await press('↵', () => keyHere('Enter'))
  await until('the answer', () => $('.ask-answer') && !busy('.ask-answer')).catch(() => null)
  seen.push(`searched for: ${[...document.querySelectorAll('.ask-query')].map((q) => q.textContent).join(' · ')}`)
  seen.push(`read: ${sources().join(' | ')}`)
  await say('What it read, each kind with its icon', 2600)
  const query = await until('a search to show', () => $('.ask-query'))
  await pointAt(query)
  await say('A search it made opens as results', 1800)
  await click(query)
  await until('the results', () => document.querySelector('.rows [role=option]'))
  await sleep(1500)
  seen.push(`search field: ${$('.search-field input')?.value}`)
  seen.push(`results: ${[...document.querySelectorAll('.rows [role=option]')].map((r) => r.getAttribute('aria-label')?.slice(0, 60)).join(' | ')}`)
  await say('Ranked by how well each matches, then by who it is from', 2600)
  return seen
}
