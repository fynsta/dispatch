// A Microsoft account's repeating events have their titles: Graph sends their occurrences with no more than their times
// and their series, and Dispatch takes the title, place and the rest from the series. Run with PROVIDERS=1, against the
// Microsoft stand-ins in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await say('A Microsoft account at work, with weekly meetings in its calendar', 2400)
  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => document.querySelectorAll('.week .event-title').length >= 4)
  await sleep(800)
  seen.push(`week: ${texts('.week .event-title').join(', ')}`)
  await say('Microsoft sends each weekly meeting without its title; Dispatch takes it from the series', 3600)
  await press('A', () => key('a'))
  await until('the agenda', () => document.querySelector('.agenda-row'))
  await sleep(800)
  seen.push(`agenda: ${texts('.agenda-row .agenda-what').join(', ')}`)
  const untitled = texts('.week .event-title, .agenda-row .agenda-what').filter((t) => /Untitled/.test(t)).length
  seen.push(`untitled: ${untitled}`)
  await say('Every occurrence has its name, place and time', 2800)
  await say('')
  return seen
}
