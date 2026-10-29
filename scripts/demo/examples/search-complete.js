// Completing a search as it is typed: operators from their first letters, people after from:, and the searches typed
// lately below the field, against Dovecot.
async ({ sleep, $, say, press, keydown, typeIn, setValue }) => {
  const seen = []
  const search = () => $('form.search input')
  const options = () => [...document.querySelectorAll('.search-saved [role=option]')].map((o) => o.textContent).join(' | ') || 'none'
  const heads = () => [...document.querySelectorAll('.search-saved .search-head')].map((h) => h.textContent).join(', ') || 'none'
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(' | ')
  const key = (label, k, modifiers) => press(label, () => keydown(search(), k, modifiers))
  const submit = () => press('↵', () => search().form.requestSubmit())

  await say('Search completes as you type', 1600)
  await press('/', () => keydown(document.body, '/'))
  await typeIn(search(), 'fr', 150)
  await sleep(700)
  seen.push(`"fr": ${options()}`)
  await say('Tab takes the operator…')
  await key('Tab', 'Tab')
  await sleep(1200)
  seen.push(`after Tab: ${search().value}; offers ${options()}`)
  await say('…and after from:, the people you write with')
  await typeIn(search(), 'le', 200)
  await sleep(900)
  seen.push(`"from:le": ${options()}`)
  await key('Tab', 'Tab')
  await sleep(600)
  await typeIn(search(), 'is:u', 150)
  await sleep(700)
  seen.push(`then "is:u": ${options()}`)
  await key('↓', 'ArrowDown')
  await submit()
  await sleep(500)
  seen.push(`completed: ${search().value}`)
  await say('↵ searches once it is all there')
  await submit()
  await sleep(1500)
  seen.push(`searched: ${subjects()}`)

  await say('', 300)
  await press('/', () => keydown(document.body, '/'))
  setValue(search(), '')
  await typeIn(search(), 'subject:invoice', 70)
  await submit()
  await sleep(1400)
  await press('Esc', () => keydown(search(), 'Escape'))
  await sleep(800)

  await say('Searches you typed come back under Recent')
  await press('/', () => keydown(document.body, '/'))
  await sleep(1400)
  seen.push(`empty field: heads ${heads()}; ${options()}`)
  await key('↓', 'ArrowDown')
  await key('↓', 'ArrowDown')
  await submit()
  await sleep(1500)
  seen.push(`picked the second recent: ${search().value}; ${subjects()}`)
  await say('', 800)
  return seen
}
