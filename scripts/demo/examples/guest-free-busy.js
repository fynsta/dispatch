// When guests are free: the event editor shows the day of each guest and the user, the event across it, who is busy
// then, whose calendar can't be seen, and moves the event to the next time all are free.
async ({ sleep, until, $, say, press, keydown, click, typeIn }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const keyIn = (el, k, modifiers) => keydown(el, k, modifiers)
  const rows = () => [...document.querySelectorAll('.guest-times-name')].map((n) => n.textContent.trim())
  const status = () => $('.guest-times-foot [role="status"]')?.textContent
  const start = () => $('.event-editor .time-picker-value[aria-label="Start time"]')?.dataset.value

  await press('G C', () => (key('g'), key('c')))
  await sleep(800)
  await say('Inviting people to a meeting', 1600)
  await press('C', () => key('c'))
  await until('the new event line', () => $('input[aria-label="New event"]'), 10000).catch(() => null)
  const line = $('input[aria-label="New event"]')
  await typeIn(line, 'Design review tomorrow 10:00 for 1h', 45)
  await sleep(500)
  await press('Tab', () => keyIn(line, 'Tab'))
  await until('the event editor', () => $('form[aria-label="New event"]'), 10000).catch(() => null)

  const guests = $('.event-editor input[aria-label="Guests"]')
  // The window filmed offscreen gets no focus events of its own, which the field needs to keep what is typed in it.
  guests.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  for (const name of ['anna', 'tom', 'lena']) {
    await typeIn(guests, name, 70)
    await until('the suggestion', () => [...document.querySelectorAll('.event-editor .suggestion')].some((s) => s.textContent.toLowerCase().includes(name)), 10000).catch(() => null)
    await sleep(300)
    await press('↵', () => keyIn(guests, 'Enter'))
    await sleep(400)
  }
  await until('the guests’ days', () => rows().length === 4, 10000).catch(() => null)
  seen.push(`rows: ${rows().join(', ')}`)
  seen.push(`at ${start()}: ${status()}`)
  await say('Each guest’s day shows under them, and who is busy then', 3000)
  await say('Lena’s calendar isn’t shared with Mila', 2200)

  await say('Next free moves it to when everyone can come')
  const next = [...document.querySelectorAll('.guest-times-foot button')].find((b) => /Next free/.test(b.textContent))
  seen.push(`offered: ${next?.textContent}`)
  await click(next)
  await until('everyone free', () => /Everyone/.test(status() ?? ''), 10000).catch(() => null)
  seen.push(`at ${start()}: ${status()}`)
  await sleep(2400)

  await say('A click on the day moves it there too')
  const track = document.querySelectorAll('.guest-times-track')[1]
  const box = track.getBoundingClientRect()
  // Just after 13:00, when Anna is busy, on a day drawn from 8 to 19.
  await click(track, { clientX: box.left + (5.15 / 11) * box.width, clientY: box.top + box.height / 2 })
  await until('busy', () => /Busy/.test(status() ?? ''), 10000).catch(() => null)
  seen.push(`clicked, at ${start()}: ${status()}`)
  await sleep(2600)

  await say('With no guest’s calendar to see, it stays out of the way')
  for (const address of ['anna@northwind.test', 'tom@northwind.test']) {
    await click($(`.event-editor .recipient-remove[aria-label="Remove ${address}"]`))
    await sleep(500)
  }
  await until('the strip gone', () => !$('.guest-times'), 10000).catch(() => null)
  seen.push(`guests left: ${[...document.querySelectorAll('.event-editor .recipient-name')].map((n) => n.textContent).join(', ')}; strip shown: ${Boolean($('.guest-times'))}`)
  await sleep(2400)
  return seen
}
