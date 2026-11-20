// Booking.com's mail that cancels a stay shows it cancelled, not its PIN as a code to copy; and the mail that booked it says
// it is cancelled since, opening the mail that cancelled it.
async ({ sleep, until, $, say, press, keydown, click, row, deliver, pointAt, fileOf }) => {
  const seen = []
  const card = () => $('.booked-cards')
  const text = (el) => el?.innerText.replace(/\s+/g, ' ').trim() ?? 'none'

  try {
    const cells = (...rows) => `<table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`
    await deliver({
      to: 'mila@test.local',
      from: 'Booking <noreply@booking.test>',
      subject: 'Thanks! Your booking is confirmed at 霧ヶ峰荘',
      html: `<p>Confirmation number: 6049271835</p><h1>Thanks Mila! Your booking in Hakone is confirmed.</h1><p>霧ヶ峰荘 is expecting you on Fri 11 Dec</p>${cells(['Check-in', 'Friday, 11 December 2026 (16:00 - 22:00)'], ['Check-out', 'Sunday, 13 December 2026 (07:00 - 10:00)'], ['Phone', '+81 460 55 0147'])}`,
    })
    await until('the confirmation', () => row(/confirmed at 霧ヶ峰荘/))
    await sleep(800)
    await say('Booking.com confirms a stay', 2200)
    await click(row(/confirmed at 霧ヶ峰荘/))
    await until('the booked card', () => card())
    seen.push(`booked: ${text(card())}`)
    await pointAt(card())
    await sleep(1600)

    const cancellation = await (await fileOf('test/hotels/booking-cancelled-2026.html')).text()
    await deliver({ to: 'mila@test.local', from: 'Booking <noreply@booking.test>', subject: 'Booking cancelled for 霧ヶ峰荘', html: cancellation })
    await pointAt(null)
    await press('Esc', () => keydown(document.body, 'Escape'))
    await until('the cancellation', () => row(/Booking cancelled/))
    await say('Then it’s cancelled', 1800)
    await click(row(/Booking cancelled/))
    await until('the cancelled card', () => card())
    seen.push(`cancellation: ${text(card())}`, `code shown: ${Boolean($('.code'))}`)
    await pointAt(card())
    await say('Its mail shows the stay cancelled, not its PIN as a code', 2800)

    await pointAt(null)
    await press('Esc', () => keydown(document.body, 'Escape'))
    await until('the confirmation again', () => row(/confirmed at 霧ヶ峰荘/))
    await click(row(/confirmed at 霧ヶ峰荘/))
    await until('the cancelled stay', () => card() &&/Cancelled in/i.test(card().innerText))
    seen.push(`booked since: ${text(card())}`)
    await pointAt(card())
    await say('And the mail that booked it says so, with the mail that cancelled it', 3000)
    await click($('.booked-mail .mail-card'))
    await until('the cancelling mail', () => /Booking cancelled for/.test(text($('.reader h1, .reader-subject'))) || /successfully cancelled/.test(document.body.innerText))
    seen.push(`opened: ${text($('.reader h1, .reader-subject'))}`)
    await pointAt(null)
    await sleep(1200)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `card: ${text(card())}`)
  }
  return seen
}
