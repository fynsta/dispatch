// The calendar: the day beside the mail with 0, an invitation that says what it clashes with, then the calendar itself
// with G then C: the week, the agenda with J, K and ↵, the day, and hiding a calendar in Manage calendars.
async ({ sleep, until, $, say, press, keydown, click, button, row }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())

  await say('A calendar in Dispatch', 1800)
  await press('D', () => key('d'))
  await until('the day', () => $('.day-panel .event'), 8000).catch(() => null)
  seen.push(`day panel: ${texts('.day-panel-head strong')} with ${texts('.day-panel .event-title')}`)
  await say('D shows today beside the mail, from the account’s CalDAV calendars', 2600)

  await say('An invitation says what it clashes with')
  await click(row(/Team offsite planning/))
  await until('the clash', () => $('.invite-clash'), 8000).catch(() => null)
  seen.push(`invite: ${$('.invite-clash')?.textContent ?? 'no clash shown'}`)
  seen.push(`day panel now: ${texts('.day-panel-head strong')}, proposed: ${$('.event.proposed') ? 'drawn' : 'missing'}`)
  await say('…and the day beside it is the invitation’s, its time drawn over what is there', 3200)
  await press('D', () => key('d'))
  await sleep(400)
  await press('U', () => key('u'))
  await sleep(500)

  await say('G then C opens the calendar')
  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => $('.week .event'), 8000).catch(() => null)
  seen.push(`week: ${$('.calendar-head h1')?.textContent}, events: ${texts('.week .event-title').join(', ')}`)
  await say('The week, each calendar in its color', 2600)

  await press('⌘3', () => key('3', { metaKey: true }))
  await until('the agenda', () => $('.agenda-row'), 8000).catch(() => null)
  seen.push(`agenda: ${texts('.agenda-row .agenda-what').join(', ')}`)
  await say('⌘3 lists the agenda; J and K go from event to event', 2200)
  for (let i = 0; i < 3; i++) {
    await press('J', () => key('j'))
    await sleep(350)
  }
  const picked = $('.agenda-row.selected .agenda-what')?.textContent
  seen.push(`picked with J: ${picked}`)
  await press('↵', () => key('Enter'))
  await until('the event’s details', () => $('.event-detail h2'), 8000).catch(() => null)
  seen.push(`opened: ${$('.event-detail h2')?.textContent}`)
  await sleep(1400)
  // The planning meeting, with its guests and the link to join it.
  const planning = [...document.querySelectorAll('.agenda-row')].find((r) => /Q4 planning/.test(r.textContent))
  await click(planning)
  await until('the meeting', () => /Q4 planning/.test($('.event-detail h2')?.textContent ?? '') && $('.event-detail .join'), 8000).catch(() => null)
  seen.push(`detail: ${$('.event-detail h2')?.textContent}, join: ${$('.event-detail .join')?.getAttribute('href')}, guests: ${texts('.event-detail .attendees li').join('; ')}`)
  await say('↵ opens an event: where, who comes, and Join for its meeting', 3200)
  await press('Esc', () => key('Escape'))
  await sleep(500)

  await press('⌘1', () => key('1', { metaKey: true }))
  await sleep(600)
  await press('→', () => key('ArrowRight'))
  await until('the day view', () => $('.week.days-1 .event'), 8000).catch(() => null)
  seen.push(`day: ${$('.calendar-head h1')?.textContent}, events: ${texts('.week .event-title').join(', ')}`)
  await say('⌘1 shows a day, → the next one; T goes back to today', 2600)
  await press('T', () => key('t'))
  await sleep(600)
  await press('⌘2', () => key('2', { metaKey: true }))
  await sleep(800)

  await say('Manage calendars names, colors and hides them')
  await click($('.calendar-head button[aria-label="Manage calendars"]'))
  await until('the calendars', () => $('.calendars .source-row'), 8000).catch(() => null)
  seen.push(`calendars: ${[...document.querySelectorAll('.calendars .source-row input[aria-label^="Name of"]')].map((i) => i.value).join(', ')}`)
  await sleep(1200)
  await click($('input[aria-label="Show Personal"]'))
  await until('Personal hidden', () => !$('input[aria-label="Show Personal"]')?.checked, 8000).catch(() => null)
  await sleep(800)
  await click(button(/^$/) && $('.sheet.calendars .close'))
  await sleep(800)
  await until('the dentist gone', () => !texts('.week .event-title').includes('Dentist'), 8000).catch(() => null)
  seen.push(`with Personal hidden: ${texts('.week .event-title').join(', ')}`)
  await say('Personal is hidden from the week', 2600)
  await say('')
  return seen
}
