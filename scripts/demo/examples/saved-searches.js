// Saved searches: kept by a name with ⌘S, suggested below the search field as it is typed in, a filter made from one,
// and changed in Settings → Searches, against Dovecot.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, setValue }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const search = () => $('form.search input')
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(' | ')
  const suggestions = () => [...document.querySelectorAll('.search-saved [role=option] .name')].map((o) => o.textContent).join(', ') || 'none'
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const enter = () => press('↵', () => keyHere('Enter'))
  const labelled = (text) => [...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(text))?.querySelector('input, select')
  async function command(name) {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn(input(), name, 50)
    await sleep(300)
    await enter()
  }
  /** Searches for `query`, then saves it by `name` with ⌘S. */
  async function save(query, name) {
    await press('/', () => keydown(document.body, '/'))
    setValue(search(), '')
    await typeIn(search(), query, 60)
    await press('↵', () => search().form.requestSubmit())
    await sleep(1400)
    await press('⌘S', () => keydown(search(), 's', { metaKey: true }))
    await sleep(400)
    input().select()
    await typeIn(input(), name, 60)
    await sleep(300)
    await enter()
    await sleep(1000)
    seen.push(`saved ${query} as ${name}: ${toast()}; found ${subjects()}`)
  }

  await say('Saved searches', 1600)
  await say('Search, then ⌘S keeps it by a name')
  await save('subject:invoice', 'Invoices')
  await say('', 300)
  await save('from:lena is:unread', 'Unread from Lena')
  await press('Esc', () => keydown(search(), 'Escape'))
  await sleep(900)

  await say('In the search field, saved searches show as you type')
  await press('/', () => keydown(document.body, '/'))
  await sleep(900)
  seen.push(`empty field suggests: ${suggestions()}`)
  await typeIn(search(), 'inv', 120)
  await sleep(700)
  seen.push(`"inv" suggests: ${suggestions()}`)
  await press('↓', () => keydown(search(), 'ArrowDown'))
  await press('↵', () => search().form.requestSubmit())
  await sleep(1500)
  seen.push(`opened: field ${search()?.value}; ${subjects()}`)
  await say('…and search again for what has come since', 1800)

  await say('A filter can start from a search')
  await click(search())
  setValue(search(), '')
  await typeIn(search(), 'lena', 100)
  await sleep(600)
  await press('↓', () => keydown(search(), 'ArrowDown'))
  await press('↵', () => search().form.requestSubmit())
  await sleep(1400)
  await command('Make a filter')
  await sleep(1500)
  seen.push(`filter from: ${labelled('From')?.value}; note: ${[...document.querySelectorAll('.sheet p.muted')].map((p) => p.textContent).find((t) => t.startsWith('From the search'))}`)
  await say('It fills in what a filter can be for, and says what it leaves out', 3000)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)

  await say('Settings → Searches lists them, to change')
  await command('Saved searches')
  await sleep(1200)
  seen.push(`settings lists: ${[...document.querySelectorAll('.saved-search-edit input:first-child')].map((i) => i.value).join(', ')}`)
  const name = document.querySelector('.saved-search-edit input')
  await click(name)
  name.select()
  await typeIn(name, 'Bills', 90)
  await sleep(800)
  await click($('.settings .close'))
  await sleep(1000)
  await press('Esc', () => keydown(search(), 'Escape'))
  await sleep(700)
  await press('/', () => keydown(document.body, '/'))
  await sleep(900)
  seen.push(`after renaming, the field suggests: ${suggestions()}`)
  await say('', 800)
  return seen
}
