// Booking time through a Dispatch server: linking to it, where people book at the same address, Settings → Booking, Share
// availability in a reply, the page the link opens as Lena sees it, booking a time, the news, the mail to the owner (in
// Mailpit's list) and the event on the Mac, cancelling, a booking link from the calendar, and an invitation in a message
// opening its event in the calendar.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, button, row, servers, guest, showPage, shot, sent }) => {
  const seen = []
  // Off the Mac, ⌘ is Ctrl, as SYSTEM=windows or linux films it.
  const mac = /Mac/.test(navigator.platform)
  const cmd = mac ? { metaKey: true } : { ctrlKey: true }
  const cmdName = (k) => (mac ? `⌘${k}` : `Ctrl+${k}`)
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const text = (selector) => $(selector)?.innerText.replace(/\s+/g, ' ').trim() ?? `no ${selector}`
  // Every notice that shows, kept, as one may come and go while the booking page is in front.
  const notices = []
  new MutationObserver(() => {
    const now = $('.toast')?.textContent
    if (now && notices.at(-1) !== now) notices.push(now)
  }).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  })
  const toast = () => notices.join(' | ')

  try {
    await say('People can book time with you, through your own Dispatch server', 2600)
    await press(cmdName(','), () => key(',', cmd))
    await sleep(700)
    await click($('#settings-server'))
    await sleep(600)
    const [address, token] = document.querySelectorAll('.server-settings input')
    await typeIn(address, servers.dispatch.url, 20)
    await typeIn(token, servers.dispatch.token, 20)
    await click(button(/Link this (Mac|computer)/))
    await until('the booking address', () => /People book at/.test(text('.server-settings')))
    await say('People book at the same address', 2000)
    seen.push(
      `server: ${text('.server-settings')
        .match(/Linked to [^.]+\.|People book at [^ ]+\./g)
        ?.join(' ')}`,
    )
    await sleep(1200)
    await shot('server-public')

    await until('the booking settings', () => $('#settings-booking'))
    await click($('#settings-booking'))
    await until('the booking link', () => $('.booking-link code'))
    seen.push(`booking link: ${text('.booking-link code')}`)
    seen.push(
      `hours: ${[...document.querySelectorAll('.booking-day')].filter((d) => d.querySelector('input:checked')).length} days, lengths: ${[...document.querySelectorAll('.booking-settings .choice [aria-checked="true"]')].map((b) => b.textContent).join(', ')}`,
    )
    await say('Settings → Booking: your own link, your hours, how long, and which calendars count', 3400)
    await shot('booking-1')
    for (const [i, top] of [520, 1040, 1560, 2080].entries()) {
      $('.settings-body').scrollTo({ top, behavior: 'smooth' })
      await sleep(900)
      await shot(`booking-${i + 2}`)
    }
    $('.settings-body').scrollTo({ top: 0, behavior: 'smooth' })
    await sleep(600)
    await press('Esc', () => key('Escape'))
    await sleep(700)

    await say('Lena asks for time next week')
    await click(row(/Time for the offsite plan/))
    await sleep(1200)
    await press('R', () => key('r'))
    await until('the composer', () => $('.composer .rich-text'))
    await sleep(600)
    await say('Share availability, from the composer')
    await click($('.composer button[aria-label="Share availability"]'))
    await until('the free days', () => document.querySelectorAll('.availability-day:not(:disabled)').length > 0)
    await click($('.availability .choice [role="radio"]:nth-child(2)'))
    // The calendar it books into: the account's main one to begin with, any other picked.
    const into = $('.availability-calendar select')
    seen.push(`booked in to begin with: ${into.selectedOptions[0].textContent}`)
    await click(into)
    const work = [...into.options].find((o) => o.textContent === 'Work')
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(into, work.value)
    into.dispatchEvent(new Event('change', { bubbles: true }))
    await say('…into any calendar of yours', 1800)
    await shot('share-availability')
    await sleep(1200)
    const offeredDays = () => [...document.querySelectorAll('.availability-day:not(:disabled)')].map((d) => d.querySelector('.availability-date').textContent)
    seen.push(`picker: ${document.querySelectorAll('.availability-day').length} days, free on ${offeredDays().join(', ')}`)
    await say('Two weeks: busy times dark, free times light. A click leaves a day out', 3200)
    const lastDay = [...document.querySelectorAll('.availability-day:not(:disabled)')].at(-1)
    await click(lastDay)
    await sleep(600)
    await click($('.availability .switch input'))
    await sleep(600)
    await click(button(/Put in/))
    await until('the link in the reply', () => /\/book\/o-/.test($('.composer .rich-text').value))
    const written = $('.composer .rich-text').value
    const link = written.match(/https?:\/\/\S+\/book\/o-\w+/)[0]
    seen.push(
      `put in: ${written
        .split('\n')
        .filter((l) => /book|^- /.test(l))
        .join(' | ')}`,
    )
    await say('A link for this message, and the next free times as text', 2800)
    await press(cmdName('↵'), () => keyHere('Enter', cmd))
    await sent()

    await say('Lena opens the link')
    let saw = await guest({ go: link })
    seen.push(`page: ${saw.text.replace(/\s+/g, ' ').slice(0, 140)}`)
    await showPage(saw)
    await sleep(2600)
    saw = await guest({ click: '.days a.chip' })
    await showPage(saw)
    await sleep(1800)
    saw = await guest({ click: '.times a.chip:nth-child(3)' })
    seen.push(`picked: ${saw.text.match(/\w+day, \d+ \w+ \d{4}\s*[\d:–]+/)?.[0].replace(/\s+/g, " ")}`)
    saw = await guest({
      fill: {
        'input[name="name"]': 'Lena Vogel',
        'textarea[name="note"]': 'Bring the venue list?',
      },
    })
    await showPage(saw)
    await say('…picks a time, and says who she is', 2400)
    saw = await guest({ click: 'form.book button[type="submit"]' })
    seen.push(`booked: ${saw.text.replace(/\s+/g, ' ').trim()}`)
    await showPage(saw)
    await say('Booked: the invitation goes from your account, and a mail to you', 2800)
    await showPage(null)

    await until('the news of the booking', () => /booked/.test(toast()), 30000)
    seen.push(`notice: ${notices.find((n) => /booked/.test(n))}`)
    await say('Dispatch says so, with her note', 2600)
    await press('G C', () => (key('g'), key('c')))
    await until('the event', () => [...document.querySelectorAll('.week .event-title, .event-title')].some((e) => /Lena Vogel/.test(e.textContent)), 30000)
    const booked = [...document.querySelectorAll('.event-title')].find((e) => /Lena Vogel/.test(e.textContent))
    seen.push(`in the calendar: ${booked.textContent}`)
    await say('…and the meeting is in your calendar', 2200)
    await click(booked.closest('.event') ?? booked)
    await until('the event’s details', () => /To cancel/.test(text('.event-detail')))
    const cancel = text('.event-detail').match(/https?:\/\/\S+\/book\/cancel\/\w+/)[0]
    seen.push(`detail: ${text('.event-detail').slice(0, 160)}`)
    await sleep(1600)
    await press('Esc', () => key('Escape'))
    await sleep(400)

    await say('The invitation carries a link to cancel')
    saw = await guest({ go: cancel })
    seen.push(`cancel page: ${saw.text.replace(/\s+/g, ' ').trim()}`)
    await showPage(saw)
    await sleep(2200)
    saw = await guest({ click: 'button[type="submit"]' })
    seen.push(`cancelled: ${saw.text.replace(/\s+/g, ' ').trim()}`)
    await showPage(saw)
    await sleep(2000)
    await showPage(null)
    await until('the news of the cancelling', () => /cancelled/.test(toast()), 30000)
    seen.push(`notice: ${notices.find((n) => /cancelled/.test(n))}`)
    await say('…and Dispatch tells you, as the meeting leaves your calendar', 3000)

    await say('A booking link from the calendar, for anyone')
    await click($('.calendar-head button[aria-label="Get a booking link"]'))
    await until('the free days', () => document.querySelectorAll('.availability-day:not(:disabled)').length > 0)
    seen.push(`calendar picker: ${text('.availability h2')}, ${text('.sheet-buttons')}`)
    await sleep(1600)
    await click(button(/Copy link/))
    await until('the copied link', () => /Copied a booking link/.test(toast()))
    seen.push(`copied: ${notices.at(-1)}`)
    await sleep(1400)
    await press('G I', () => (key('g'), key('i')))
    await until('the invitation', () => !$('.calendar') && row(/Invitation: Design review/))

    await say('An invitation in a message…')
    await click(row(/Invitation: Design review/))
    await until('the invitation card', () => $('.invite-title'))
    await sleep(1400)
    seen.push(`invitation: ${text('.invite .note-what')}`)
    await say('…its title opens it in the calendar', 2000)
    await click($('.invite-title'))
    await until('the event opened', () => /Design review/.test(text('.event-detail')), 15000)
    seen.push(`opened: ${text('.calendar-head h1')} | ${text('.event-detail').slice(0, 80)}`)
    await sleep(2400)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `notices: ${toast()}`)
  }
  return seen
}
