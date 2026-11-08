// Each section is shown again as it was left: Mail with its search and the conversation open in it, after the calendar
// and Tasks.
async ({ sleep, $, say, press, keydown, typeIn, pointAt }) => {
  const seen = []
  const key = (k, m) => keydown(document.body, k, m)
  const go = (k) => press(`G ${k.toUpperCase()}`, () => (key('g'), key(k)))
  const title = () => $('header h1')?.firstChild?.textContent
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((n) => n.textContent).join(', ')
  const opened = () => $('.reader h1, .reader h2')?.textContent ?? 'none'

  await say('Search Mail and open a result', 1800)
  await press('/', () => key('/'))
  await sleep(400)
  await typeIn($('form.search-field input'), 'offsite')
  await press('↵', () => $('form.search-field').requestSubmit())
  await sleep(1500)
  seen.push(`searched: ${title()} — ${subjects()}`)
  await press('O', () => key('o'))
  await sleep(1500)
  seen.push(`open: ${opened()}`)

  await say('Go to the calendar, then Tasks')
  await go('c')
  await sleep(1400)
  seen.push(`calendar shows: ${Boolean($('.calendar'))}, reader: ${Boolean($('.reader'))}`)
  await go('k')
  await sleep(1400)
  seen.push(`tasks show: ${Boolean($('.tasks-view'))}`)

  await say('G M: Mail as it was left, the search and the conversation still open')
  await go('m')
  await sleep(1600)
  seen.push(`back in Mail: ${title()}, open: ${opened()}`)
  await press('Esc', () => key('Escape'))
  await sleep(1400)
  seen.push(`after Esc: ${title()} — ${subjects()}`)
  await pointAt(null)
  await sleep(800)
  return seen
}
