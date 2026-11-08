// Each section keeps its pages: going back from a conversation finds the list scrolled where it was, and the calendar
// comes back at the week it was left at.
async ({ sleep, $, say, press, keydown, click, wheel, pointAt }) => {
  const seen = []
  const key = (k, m) => keydown(document.body, k, m)
  const go = (k) => press(`G ${k.toUpperCase()}`, () => (key('g'), key(k)))
  const page = () => [...document.querySelectorAll('.list-row')].find((r) => !r.closest('[hidden]'))?.closest('.kept-page')
  const scrolled = () => Math.round(page()?.scrollTop ?? -1)
  const title = () => $('header h1')?.firstChild?.textContent

  await say('Scroll down the list', 1600)
  await wheel(page(), 900)
  await sleep(900)
  const at = scrolled()
  seen.push(`scrolled to ${at}`)

  await say('Open a conversation far down')
  const row = [...page().querySelectorAll('.list-row')].find((r) => r.getBoundingClientRect().top > 200)
  const subject = row.querySelector('.subject').textContent
  await click(row)
  await press('O', () => key('o'))
  await sleep(1400)
  seen.push(`open: ${subject}, list on screen: ${Boolean(page())}`)

  await say('Back to the list: it is where it was')
  await press('Esc', () => key('Escape'))
  await sleep(1400)
  seen.push(`back: scrolled to ${scrolled()} (was ${at})`)

  await say('A week ahead in the calendar, then Mail, then the calendar again')
  await go('c')
  await sleep(1200)
  await press('→', () => key('ArrowRight'))
  await sleep(1000)
  const week = title()
  await go('m')
  await sleep(1200)
  seen.push(`Mail again: scrolled to ${scrolled()} (was ${at})`)
  await go('c')
  await sleep(1400)
  seen.push(`calendar again: ${title()} (was ${week})`)
  await pointAt(null)
  await sleep(800)
  return seen
}
