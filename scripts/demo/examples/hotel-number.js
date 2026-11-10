// A travel agency’s mail giving the hotel’s confirmation number, as Trip.com’s, changes the booking rather than making one: the mail that booked
// the stay shows the hotel’s new number in place of its own, opening the mail that gave it, and that mail the one it changed from.
async ({ sleep, $, say, press, keydown, click, row, deliver, pointAt, shot }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const card = () => $('.booked-cards')
  const text = (el) => el?.innerText.replace(/\s+/g, ' ').trim() ?? 'none'
  const hotel = 'Lakeside Pine Hotel (Two Rivers Area)'
  const stay = (lead) =>
    `<p>${lead}</p><table><tr><td>Check-in</td><td>Dec 11, 2026  After 15:00 Hotel's local time</td></tr><tr><td>Check-out</td><td>Dec 13, 2026  Before 12:00 Hotel's local time</td></tr><tr><td>Address</td><td>No. 8 Pine Road, Hangzhou</td></tr></table><p>Call hotel +86-571-5550142</p>`
  const open = async (subject, shows = () => card()) => {
    for (let tries = 0; !shows(); tries++) {
      if (tries > 5) throw new Error(`${subject} never showed its card`)
      await click(row(subject))
      await sleep(1500)
    }
  }
  const back = async () => {
    await pointAt(null)
    await press('Esc', () => keydown(document.body, 'Escape'))
  }

  try {
    await deliver({
      to: 'mila@test.local',
      from: 'Tripsy <en_htl_noreply@tripsy.test>',
      subject: `[Booking confirmation] Your booking at ${hotel} has been confirmed-NoReply`,
      html: stay(`Your stay at ${hotel} is confirmed</p><p>Hotel confirmation number: 1688900000001982`),
    })
    await until(() => row(/has been confirmed/))
    await sleep(800)
    await say('Tripsy confirms a stay, with the hotel’s number', 2200)
    await open(/has been confirmed/)
    seen.push(`confirmed: ${text(card())}`)
    await pointAt(card())
    await shot('confirmed')
    await sleep(1600)

    await deliver({
      to: 'mila@test.local',
      from: 'Tripsy <en_htl_noreply@tripsy.test>',
      subject: `The confirmation number for your booking at ${hotel} has been provided-NoReply`,
      html: stay(`Your hotel confirmation number has been provided by ${hotel}</p><p>Updated hotel confirmation number: Y2BS0000110003`),
    })
    await back()
    await until(() => row(/has been provided/))
    await say('Then the hotel gives a number of its own', 2000)
    await open(/has been provided/, () => card() && /changed from/i.test(card().innerText))
    seen.push(`provided: ${text(card())}`)
    await pointAt(card())
    await shot('provided')
    await say('Its mail shows the stay as changed from the booking', 2600)

    await back()
    await until(() => row(/has been confirmed/))
    await open(/has been confirmed/, () => card() && /changed since/i.test(card().innerText))
    seen.push(`confirmed since: ${text(card())}`)
    await pointAt(card())
    await shot('confirmed-since')
    await say('And the booking shows the hotel’s new number, with the mail that gave it', 3000)
    await pointAt(null)
    await sleep(1000)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `card: ${text(card())}`)
  }
  return seen
}
