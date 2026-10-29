// Opening unread mail on Gmail marks it read in the list and in the sidebar's count.
async ({ sleep, click, keydown }) => {
  const seen = []
  const counts = () => [...document.querySelectorAll('.sidebar .count')].map((c) => c.textContent).join(',')
  const state = (s) => seen.push(`${s}: sidebar ${counts()}, rows ${[...document.querySelectorAll('.list-row')].map((r) => (r.className.includes('unread') ? '*' : '') + r.textContent.slice(0, 22)).join(' | ')}`)
  await sleep(2000)
  state('before')
  for (let i = 0; i < 3; i++) {
    const r = document.querySelector('.list-row.unread')
    if (!r) break
    await click(r)
    await sleep(3500)
    keydown(document.body, 'Escape')
    await sleep(1000)
    state(`opened ${i + 1}`)
  }
  await sleep(4000)
  state('end')
  return seen
}
