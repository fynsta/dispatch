// Guests in other time zones: the event editor shows each guest's local time for the event's start, muted where people
// aren't up, and Settings → Calendars gives the week's hours a second zone.
async ({ sleep, until, $, say, press, keydown, click, typeIn, button, pointAt }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const choose = (select, value) => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const clocks = () =>
    [...document.querySelectorAll('.event-editor .recipient')].flatMap((r) => {
      const clock = r.querySelector('.guest-clock:not(.guest-clock-none)')
      return clock ? [`${r.querySelector('.recipient-name').textContent} ${clock.querySelector('.event-zone-name').textContent}${clock.classList.contains('guest-clock-late') ? ' (muted)' : ''} (${clock.title})`] : []
    })

  await press('G C', () => (key('g'), key('c')))
  await sleep(800)
  await say('Inviting people who are in other time zones', 1800)
  await press('C', () => key('c'))
  await until('the new event field', () => $('input[aria-label="New event"]'), 10000).catch(() => null)
  const line = $('input[aria-label="New event"]')
  await typeIn(line, 'Design review tomorrow 10:00 for 1h', 45)
  await sleep(500)
  await press('Tab', () => keydown(line, 'Tab'))
  await until('the new event form', () => $('form[aria-label="New event"]'), 10000).catch(() => null)

  const guests = $('.event-editor input[aria-label="Guests"]')
  guests.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  for (const name of ['anna', 'tom', 'lena']) {
    await typeIn(guests, name, 70)
    await until('the suggestion', () => [...document.querySelectorAll('.event-editor .suggestion')].some((s) => s.textContent.toLowerCase().includes(name)), 10000).catch(() => null)
    await sleep(300)
    await press('↵', () => keydown(guests, 'Enter'))
    await sleep(400)
  }

  await until('the clocks', () => clocks().length > 1, 10000).catch(() => null)
  seen.push(`clocks found: ${clocks().join(' · ')}`)
  await say('Anna organizes meetings in Tokyo, so her time there shows by itself', 3000)
  await say('Tom’s mail is sent at UTC−5, so his time shows too', 3000)

  await say('Nothing says where Lena is: the globe on her picks it, and Dispatch remembers it', 2800)
  const globe = $('select[aria-label="Time zone of Lena Vogel"]').closest('.guest-clock')
  await pointAt(globe)
  await sleep(1000)
  choose($('select[aria-label="Time zone of Lena Vogel"]'), 'Europe/Lisbon')
  await pointAt(null)
  await sleep(1400)
  seen.push(`clocks at 10:00: ${clocks().join(' · ')}`)
  await say('Each guest’s time when it starts, muted outside 8:00–20:00', 3200)

  await say('Moving the start moves their times with it')
  const start = $('.event-editor .time-picker-value[aria-label="Start time"]')
  await click(start)
  await sleep(500)
  const option = [...document.querySelectorAll('[role=option]')].find((o) => /^(5:00\sPM|17:00)$/.test(o.textContent.trim()))
  option.scrollIntoView({ block: 'center' })
  await click(option)
  await sleep(1400)
  seen.push(`clocks after moving: ${clocks().join(' · ')}`)
  await sleep(1800)
  await click(button(/Make event/))
  await until('the form gone', () => !$('form[aria-label="New event"]'), 10000).catch(() => null)
  await sleep(800)

  await say('Settings → Calendars adds a second time zone to the week’s hours')
  await press('⌘,', () => key(',', { metaKey: true }))
  await until('Calendars', () => button(/Calendars/), 10000).catch(() => null)
  await click(button(/Calendars/))
  await sleep(700)
  const row = [...document.querySelectorAll('.stacked.inline')].find((r) => /Second time zone/.test(r.textContent))
  row.scrollIntoView({ block: 'center' })
  await sleep(500)
  const tokyo = [...row.querySelectorAll('option')].findIndex((o) => o.textContent === 'Asia/Tokyo')
  choose(row.querySelector('select'), String(tokyo))
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(900)
  seen.push(`gutter: ${$('.week-head .gutter')?.textContent}; first hours: ${[...document.querySelectorAll('.hours span')].slice(8, 11).map((s) => s.textContent.replace(/\s+/g, ' ')).join(' | ')}`)
  await say('Each hour shows Tokyo’s beneath it', 3000)
  return seen
}
