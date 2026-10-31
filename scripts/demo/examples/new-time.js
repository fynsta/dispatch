// A guest proposes another time for a meeting of the user's, who moves it there; then the user proposes another time
// for an invitation that clashes with their lunch.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, row }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  const review = () => [...document.querySelectorAll('.event')].filter((e) => /Design review/.test(e.textContent))

  await until('the proposal', () => row(/New time proposed/))
  await say('Anna proposes another time for your meeting', 2000)
  await click(row(/New time proposed/))
  await until('the proposal card', () => $('.invite.proposal'))
  await sleep(900)
  seen.push(`proposal: ${text('.invite.proposal')}`)
  await say('The time it is at, the time she asks for, and her note', 2600)
  await click(button(/^Move to/))
  await until('it to move', () => /Moved/.test(text('.invite.proposal') ?? ''))
  seen.push(`after Move: ${text('.invite.proposal')}`)
  await say('Moved, and the guests get the new time', 2200)

  await press('G C', () => (key('g'), key('c')))
  await until('the calendar', () => $('.calendar-body'))
  await sleep(1200)
  // The meeting is in the days ahead, which may be next week.
  if (!review().length) await press('→', () => key('ArrowRight'))
  await until('the meeting in the calendar', () => review().length > 0)
  await sleep(1000)
  seen.push(`in the calendar: ${review().map((e) => e.textContent.replace(/\s+/g, ' ').trim()).join(' | ')}`)
  await say('In the calendar it is at the new time', 2200)

  await press('G I', () => (key('g'), key('i')))
  await until('the invitation', () => row(/Design sprint kickoff/))
  await click(row(/Design sprint kickoff/))
  await until('the invitation card', () => $('.invite'))
  await sleep(900)
  seen.push(`invitation: ${text('.invite')}`)
  await say('An invitation that clashes with lunch', 2000)
  await click(button(/^New time/))
  await until('the free times', () => $('.new-time-free button'))
  await sleep(500)
  const picked = () => [...document.querySelectorAll('.new-time [data-value]')].map((e) => e.getAttribute('data-value')).join(' ')
  seen.push(`first: ${picked()}; free: ${text('.new-time-free')}`)
  await say('Day and time as in the event editor, starting at a time you are free', 2400)
  await click(document.querySelectorAll('.new-time-free button')[1])
  await sleep(700)
  seen.push(`picked: ${picked()}`)
  await say('Then a note for Lena', 1600)
  await typeIn($('.new-time-note'), 'Lunch is booked then. Does Friday afternoon work?', 30)
  await press('↵', () => keyHere('Enter'))
  await until('the proposal to go', () => /You proposed/.test(text('.invite') ?? ''))
  seen.push(`after proposing: ${text('.invite')}`)
  await say('Lena gets the proposal; the invitation says what you asked for', 2600)
  await sleep(1000)
  return seen
}
