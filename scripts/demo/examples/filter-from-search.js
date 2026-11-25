async ({ sleep, until, $, say, press, keydown, typeIn, setValue, click, button, palette }) => {
  const seen = []
  const labelled = (text) => [...document.querySelectorAll('.sheet label')].find((l) => l.querySelector('span')?.textContent === text)?.querySelector('input, select')
  const choose = (select, value) => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }

  await say('Search for mail from two shops, but not refunds', 2000)
  await press('/', () => keydown(document.body, '/'))
  const field = await until('the search field', () => $('.search-field input'))
  await typeIn(field, 'from:papershop.test OR from:bookstore.test -refund in:inbox')
  await press('↵', () => $('.search-field').requestSubmit())
  await sleep(1500)

  await say('⌘K → Make a filter from this search')
  await palette('Make a filter from this search')
  const search = await until('the search field of the filter', () => labelled('Matches the search'))
  await sleep(800)
  seen.push(`search: ${search.value}`)
  seen.push(`note: ${$('.sheet p.muted.small')?.textContent}`)
  await say('Gmail takes the whole search; only where the mail is now is left out', 2600)

  await say('Label it Receipts, and leave it in the inbox')
  const label = labelled('Label it')
  await click(label)
  choose(label, 'Receipts')
  await sleep(800)
  await click(button(/^Add filter$/))
  await sleep(1500)

  await palette('Filters')
  await until('the filter list', () => $('.sheet .filters li'))
  await sleep(600)
  seen.push(`filters: ${[...document.querySelectorAll('.sheet .filters li > span')].map((s) => s.textContent).join(' | ')}`)
  await say('The filter, as Gmail keeps it', 2200)
  return seen
}
