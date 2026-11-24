// A search's results: the mail, events and tasks it finds in one list, ranked by the best match; J moves through all
// of them, a chip shows one kind, and the menu orders them by time.
async ({ sleep, until, $, say, press, keydown, setValue, click, shot }) => {
  const seen = []
  const nameOf = (r) => r.querySelector('.subject')?.textContent ?? r.querySelector('.sender')?.textContent
  const rows = () => [...document.querySelectorAll('.rows [role=option]')].map(nameOf)
  const selected = () => nameOf($('.rows [aria-selected=true]')) ?? '?'
  const chip = (re) => [...document.querySelectorAll('.results-chip, .results-order')].find((b) => re.test(b.textContent))

  await until('the inbox', () => $('.list-row'))
  await say('Search finds mail, events and tasks in one list', 1800)
  await press('/', () => keydown(document.body, '/'))
  const field = await until('the search field', () => $('.window-bar .search-field input'))
  await say('Tab in the empty field picks what to search')
  for (let i = 0; i < 3; i++) await press('Tab', () => keydown(field, 'Tab'))
  seen.push(`after Tab ×3: ${$('.search-scope').textContent}`)
  await shot('search-scope')
  for (let i = 0; i < 3; i++) await press('⇧Tab', () => keydown(field, 'Tab', { shiftKey: true }))
  seen.push(`back to: ${$('.search-scope').textContent}`)
  setValue(field, 'offsite')
  await say('What the words find shows as they are typed')
  await until('results under the field', () => document.querySelectorAll('.search-saved .live').length >= 4, 30_000)
  await sleep(800)
  seen.push(`typed: ${[...document.querySelectorAll('.search-saved .live .name')].map((n) => n.textContent).join(' | ')}`)
  await shot('search-live')
  await press('↵', () => field.form?.requestSubmit())
  await until('an event among the results', () => $('.result-row'), 30_000)
  await sleep(1500)
  seen.push(`results: ${rows().join(' | ')}`)
  await shot('search-results')

  await say('Beside the list, an event or task shows as its own section shows it')
  await click([...document.querySelectorAll('.result-row')].find((r) => /Offsite planning/.test(r.textContent)))
  await until('the event beside the list', () => $('.result-preview .event-detail'))
  await sleep(1200)
  seen.push(`preview: ${$('.result-preview')?.textContent.slice(0, 60)}`)
  await shot('search-preview')

  await say('J moves through all of them')
  for (let i = 0; i < 2; i++) await press('J', () => keydown(document.body, 'j'))
  await sleep(1000)
  seen.push(`after J J: ${selected()}, preview: ${$('.result-preview') ? 'shown' : 'none'}`)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(800)
  seen.push(`after J: ${selected()}`)

  await say('A chip shows one kind')
  await click(chip(/Tasks$/))
  await sleep(900)
  seen.push(`tasks: ${rows().join(' | ')}`)
  await click(chip(/All$/))
  await sleep(700)

  await say('…and the menu orders them by time')
  await click(chip(/Best match/))
  await sleep(500)
  await click([...document.querySelectorAll('[role=menuitemcheckbox]')].find((m) => /Newest/.test(m.textContent)))
  await sleep(1200)
  seen.push(`newest: ${rows().join(' | ')}`)
  await say('')
  return seen
}
