// The second zone's hours in the week New York's clocks went back (1 November 2026): by the side what most days show,
// and Sunday's own, before the change, in its column.
async ({ sleep, $, press, keydown, shot }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  await press('G C', () => (key('g'), key('c')))
  await waitFor(() => $('.week .day-column'))
  // To the week of 1 November 2026 from whenever this is filmed.
  const back = new Date() > new Date(2026, 10, 7)
  for (let i = 0; i < 520 && !/November 1 – 7, 2026/.test($('h1')?.textContent ?? ''); i++) {
    key(back ? 'ArrowLeft' : 'ArrowRight')
    await sleep(100)
  }
  $('.week-grid').scrollTop = 0
  await sleep(800)
  seen.push(`week: ${$('h1')?.textContent}`)
  seen.push(`side: ${[...document.querySelectorAll('.hours span')].slice(0, 8).map((s) => s.textContent).join(', ')}`)
  seen.push(...[...document.querySelectorAll('.week .day-column')].map((c, i) => `${document.querySelectorAll('.week-head .week-day')[i].textContent}: ${[...c.querySelectorAll('.zone-hour')].map((n) => n.textContent).join(', ') || 'as the side'}`))
  await shot('calendar-zone-hours')
  return seen
}
