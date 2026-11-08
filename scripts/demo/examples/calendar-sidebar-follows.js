// The sidebar's month follows the calendar: → and ← move the day it marks, into the next month and back, and T to today.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const state = (label) => seen.push(`${label}: view ${$('h1')?.textContent} | sidebar ${$('.sidebar-month .date-picker-head')?.textContent.trim()}, marked ${$('.sidebar-month .date-picker-chosen')?.getAttribute('aria-label')}`)

  await press('G C', () => (key('g'), key('c')))
  await waitFor(() => $('.week .event'))
  await sleep(800)
  state('start')
  await say('The month in the sidebar follows the calendar')
  for (let i = 0; i < 4; i++) {
    await press('→', () => key('ArrowRight'))
    await sleep(500)
  }
  state('→ ×4')
  await sleep(1200)
  await press('M', () => key('m'))
  await press('→', () => key('ArrowRight'))
  await sleep(1400)
  state('month, →')
  await say('A day picked there shows in the calendar')
  const pick = [...document.querySelectorAll('.sidebar-month .date-picker-day')].find((d) => d.textContent === '20' && !d.classList.contains('date-picker-other'))
  await click(pick)
  await sleep(1400)
  state('picked the 20th')
  await say('T comes back to today, in both')
  await press('T', () => key('t'))
  await sleep(1400)
  state('T')
  await press('W', () => key('w'))
  await sleep(800)
  await say('')
  return seen
}
