// Settings has a search field: typing lists the settings that match, and ↵ or a click opens the one's section and flashes it.
async ({ sleep, $, say, press, keydown, typeIn, click }) => {
  const seen = []
  const search = () => $('.settings-nav .sheet-search input')
  const results = () => [...document.querySelectorAll('.settings-results button')].map((b) => b.textContent.trim())
  const current = () => $('.settings-body h2')?.textContent ?? 'none'
  const clear = async () => {
    search().focus()
    await press('Esc', () => keydown(search(), 'Escape'))
    await sleep(500)
  }

  await say('Search in Settings', 1800)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(900)
  seen.push(`opened on: ${current()}`)

  await say('Typing lists what matches')
  search().focus()
  await typeIn(search(), 'dark', 120)
  await sleep(1200)
  seen.push(`dark: ${results().join(' | ')}`)
  await say('A click opens its section and flashes the setting')
  await click([...document.querySelectorAll('.settings-results button')].find((b) => /Theme/.test(b.textContent)))
  await sleep(1800)
  seen.push(`after click: ${current()}, field "${search().value}"`)

  await say('Words people look for it by work too: “pgp”')
  search().focus()
  await typeIn(search(), 'pgp', 120)
  await sleep(1000)
  seen.push(`pgp: ${results().join(' | ')}`)
  await say('↵ opens the first result')
  await press('↵', () => keydown(search(), 'Enter'))
  await sleep(1800)
  seen.push(`after ↵: ${current()}`)

  await say('Nothing matching says so; Esc clears the field')
  search().focus()
  await typeIn(search(), 'zzzz', 120)
  await sleep(1400)
  seen.push(`zzzz: ${$('.settings-results')?.textContent.trim()}`)
  await clear()
  seen.push(`after Esc: field "${search().value}", Settings ${$('.settings') ? 'still open' : 'closed'}`)
  await sleep(1200)
  return seen
}
