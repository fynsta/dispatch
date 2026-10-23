// Stills of the cards above a message and the event view, side by side in one look: an invitation, a guest's answer,
// mail that came back, and an event called off in the calendar. Run with SHOTS=<folder>.
async ({ sleep, $, press, keydown, click, row, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  for (const [subject, card, name] of [
    [/Design sprint kickoff/, '.invite', 'invitation'],
    [/Accepted: Founder Labs/, '.invite', 'reply'],
    [/Delivery Status/, '.bounce', 'bounce'],
  ]) {
    await until(`the row for ${name}`, () => row(subject))
    await click(row(subject))
    await until(`the ${name} card`, () => $(card))
    await sleep(1200)
    seen.push(`${name}: ${text(card)}`)
    await shot(name)
    await press('G I', () => (key('g'), key('i')))
    await sleep(500)
  }
  await press('G C', () => (key('g'), key('c')))
  await until('the cancelled event', () => [...document.querySelectorAll('.event')].some((e) => /Mentoring/.test(e.textContent)))
  await click([...document.querySelectorAll('.event')].find((e) => /Mentoring/.test(e.textContent)))
  await until('the event view', () => /Mentoring/.test(text('.event-detail') ?? ''))
  await sleep(800)
  seen.push(`event: ${text('.event-detail')}`)
  await shot('event-cancelled')
  return seen
}
