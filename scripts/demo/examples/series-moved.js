// A weekly event moved from Wednesday to Thursday, all of it: every week after is on Thursday too, not only the first.
async ({ sleep, $, say, press, keydown, click, drag }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const waitFor = async (test, timeout = 15000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const columns = () => [...document.querySelectorAll('.week .day-column')]
  const review = () => [...document.querySelectorAll('.week .event:not(.ghost)')].find((e) => /Founder Labs review/.test(e.textContent))
  // Which of the week's columns, Sunday 0, the review is in.
  const dayOf = () => {
    const r = review()?.getBoundingClientRect()
    return r ? columns().findIndex((c) => c.getBoundingClientRect().left <= r.left + 2 && c.getBoundingClientRect().right >= r.left + 2) : null
  }
  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

  await press('G C', () => (key('g'), key('c')))
  await waitFor(review)
  $('.week-grid').scrollTop = 8 * 64
  await sleep(600)
  seen.push(`this week: ${weekdays[dayOf()]}`)
  await say('The review repeats every Wednesday; drag it to Thursday', 2200)
  await drag(review(), columns()[4].getBoundingClientRect().left - columns()[3].getBoundingClientRect().left, 0)
  await waitFor(() => $('[role=alertdialog]'))
  seen.push(`asked: ${$('[role=alertdialog]')?.textContent.replace(/\s+/g, ' ').trim()}`)
  await sleep(1200)
  await say('All events moves the whole series', 1600)
  await click([...document.querySelectorAll('[role=alertdialog] button')].find((b) => /All events/.test(b.textContent)))
  await waitFor(() => dayOf() === 4)
  await sleep(1200)
  seen.push(`moved: ${weekdays[dayOf()]}`)
  for (const week of [1, 2]) {
    await say(week === 1 ? 'Next week it is on Thursday too' : 'And the week after', 1200)
    await press('→', () => key('ArrowRight'))
    await waitFor(review)
    await sleep(1400)
    seen.push(`week +${week}: ${weekdays[dayOf()]}`)
  }
  await say('')
  return seen
}
