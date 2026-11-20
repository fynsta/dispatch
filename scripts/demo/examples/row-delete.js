// A conversation's row, under the pointer, has Delete beside Star and Done, which moves it to Trash; Z brings it back.
async ({ sleep, until, act, $, say, press, keydown, click, row }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(' | ')
  // The pointer here is drawn, so :hover never applies; the row it is on shows its buttons as a real one would.
  const style = document.createElement('style')
  style.textContent = '.list-row.pointed .quick { display: flex } .list-row.pointed .date { visibility: hidden }'
  document.head.append(style)
  const point = (r) => (document.querySelectorAll('.list-row.pointed').forEach((p) => p.classList.remove('pointed')), r?.classList.add('pointed'))

  await until('the list', () => $('.list-row'), 10000).catch(() => null)
  await sleep(1500)
  seen.push(`list: ${subjects()}`)
  const sale = row(/Autumn sale/)
  const remove = sale.querySelector('button[aria-label="Delete"]')
  await act(async () => {
    point(sale)
    await sleep(3200)
  })()
  await say('Under the pointer, a row has Star, Done and Delete', 2400)
  seen.push(`buttons on the row: ${[...sale.querySelectorAll('.quick button')].map((b) => b.title.replace(/\s+/g, ' ')).join(' | ')}`)
  await say('Delete moves that conversation to Trash, not the selected one')
  await click(remove)
  point(null)
  await sleep(1200)
  seen.push(`after Delete: ${subjects()}; toast: ${$('.toast')?.textContent.trim() ?? 'none'}`)
  await sleep(1200)
  await say('Z brings it back')
  await press('Z', () => keydown(document.body, 'z'))
  await until('the Autumn sale mail', () => row(/Autumn sale/), 10000).catch(() => null)
  await sleep(1200)
  seen.push(`after Z: ${subjects()}`)
  await sleep(800)
  return seen
}
