// New mail's notifications say what the reader's cards make of it: an invitation's time and place, and where it moved
// from; a guest's answer; a cancelling; a sign-in code to copy; a bounce and a read receipt; a flight. Run with NOTIFY=1,
// which shows them in the filmed page as the Mac would while Dispatch is in the background.
async ({ sleep, until, say, deliver, notifications, dismissNotifications }) => {
  const seen = []
  const mila = 'mila@test.local'
  const pad = (n) => String(n).padStart(2, '0')
  // A day from today at a time, as iCalendar writes local times.
  const at = (days, hour, minute = 0) => {
    const d = new Date()
    d.setDate(d.getDate() + days)
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(hour)}${pad(minute)}00`
  }
  const ics = (method, lines) =>
    ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Demo//EN', `METHOD:${method}`, 'BEGIN:VEVENT', `DTSTAMP:${at(0, 8)}Z`, ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
  const planning = (sequence, start, end, room, more = []) => [
    'UID:offsite-planning@demo.local',
    `SEQUENCE:${sequence}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    'SUMMARY:Offsite planning',
    `LOCATION:${room}`,
    'ORGANIZER;CN=Lena Vogel:mailto:lena@test.local',
    `ATTENDEE;CN=Mila Krause;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${mila}`,
    ...more,
  ]

  /** Delivers `message`, then waits for its notification and keeps what it said. */
  async function arrives(message) {
    const before = notifications().length
    await deliver({ to: mila, ...message })
    await until(`the notification of “${message.subject}”`, () => notifications().length > before, 30000)
    const { title, subtitle, body, actions } = notifications().at(-1)
    seen.push(`${title} | ${subtitle} | ${body} | ${actions.join(', ')}`)
    await sleep(3200)
  }

  try {
    await say('Notifications say what the mail is about', 2200)

    await say('An invitation: when and where', 1600)
    await arrives({
      from: 'Lena Vogel <lena@test.local>',
      subject: 'Invitation: Offsite planning',
      text: '-----------------------------------\nYou have been invited to the following event.\n-----------------------------------',
      calendar: { method: 'REQUEST', text: ics('REQUEST', planning(0, at(1, 10), at(1, 11), 'Room 4')) },
    })

    await say('It moves: from when and where, to when and where', 2000)
    await arrives({
      from: 'Lena Vogel <lena@test.local>',
      subject: 'Updated invitation: Offsite planning',
      text: '-----------------------------------\nThis event has been changed.\n-----------------------------------',
      calendar: { method: 'REQUEST', text: ics('REQUEST', planning(1, at(2, 14), at(2, 15), 'Room 3')) },
    })

    await say('It is called off', 1600)
    await arrives({
      from: 'Lena Vogel <lena@test.local>',
      subject: 'Cancelled event: Offsite planning',
      text: '-----------------------------------\nThis event has been cancelled.\n-----------------------------------',
      calendar: { method: 'CANCEL', text: ics('CANCEL', [...planning(2, at(2, 14), at(2, 15), 'Room 3'), 'STATUS:CANCELLED']) },
    })
    dismissNotifications()

    await say('A guest answers Mila’s invitation', 1800)
    await arrives({
      from: 'Jonas Weber <jonas@test.local>',
      subject: 'Accepted: Team lunch',
      text: '-----------------------------------\nJonas Weber has accepted this invitation.\n-----------------------------------',
      calendar: {
        method: 'REPLY',
        text: ics('REPLY', ['UID:team-lunch@demo.local', `DTSTART:${at(3, 12)}`, `DTEND:${at(3, 13)}`, 'SUMMARY:Team lunch', 'LOCATION:Trattoria Sole', `ORGANIZER;CN=Mila Krause:mailto:${mila}`, 'ATTENDEE;CN=Jonas Weber;PARTSTAT=ACCEPTED:mailto:jonas@test.local', 'COMMENT:See you there!']),
      },
    })

    await say('A sign-in code, ready to copy', 1800)
    await arrives({
      from: 'Northwind <security@northwind.test>',
      subject: 'Your Northwind sign-in code',
      text: 'Hi Mila,\n\nYour verification code is 482913.\n\nIt expires in 10 minutes. If you didn’t try to sign in, you can ignore this mail.',
    })
    dismissNotifications()

    await say('Mail that couldn’t be delivered', 1800)
    await arrives({
      from: 'Mail Delivery System <mailer-daemon@test.local>',
      subject: 'Undelivered Mail Returned to Sender',
      contentType: 'multipart/report; report-type=delivery-status; boundary="report"',
      body: [
        '--report',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'This is the mail system at host mx.test.local.',
        '',
        '--report',
        'Content-Type: message/delivery-status',
        '',
        'Reporting-MTA: dns; mx.test.local',
        '',
        'Final-Recipient: rfc822; ben@test.local',
        'Action: failed',
        'Status: 5.2.2',
        'Diagnostic-Code: smtp; 552 5.2.2 Mailbox full',
        '',
        '--report',
        'Content-Type: text/rfc822-headers',
        '',
        `From: Mila Krause <${mila}>`,
        'To: ben@test.local',
        'Subject: Offsite agenda',
        'Message-ID: <agenda@demo.local>',
        '',
        '--report--',
        '',
      ].join('\r\n'),
    })

    await say('A read receipt', 1600)
    await arrives({
      from: 'Jonas Weber <jonas@test.local>',
      subject: 'Read: Offsite agenda',
      contentType: 'multipart/report; report-type=disposition-notification; boundary="report"',
      body: [
        '--report',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Your message was displayed.',
        '',
        '--report',
        'Content-Type: message/disposition-notification',
        '',
        'Final-Recipient: rfc822; jonas@test.local',
        'Original-Message-ID: <agenda@demo.local>',
        'Disposition: manual-action/MDN-sent-manually; displayed',
        '',
        '--report--',
        '',
      ].join('\r\n'),
    })
    dismissNotifications()

    await say('A flight booking', 1600)
    const departs = at(4, 9, 40).replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)00/, '$1-$2-$3T$4:$5:00')
    const lands = at(4, 11, 5).replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)00/, '$1-$2-$3T$4:$5:00')
    await arrives({
      from: 'Skyline Travel <bookings@skyline.test>',
      subject: 'Your trip to Vienna',
      html: `<script type="application/ld+json">[{"@context":"http://schema.org","@type":"FlightReservation","reservationNumber":"K7Q2LM","underName":{"@type":"Person","name":"Mila Krause"},"reservationFor":{"@type":"Flight","flightNumber":"1236","airline":{"@type":"Airline","name":"Austrian","iataCode":"OS"},"departureAirport":{"@type":"Airport","name":"Frankfurt Airport","iataCode":"FRA"},"departureTime":"${departs}","arrivalAirport":{"@type":"Airport","name":"Vienna International Airport","iataCode":"VIE"},"arrivalTime":"${lands}"}}]</script><p>Your flight is booked. Have a good trip!</p>`,
    })
    await sleep(1500)
  } catch (e) {
    seen.push(`failed: ${e.message}`)
  }
  seen.push(...notifications().map((n) => `shown: ${n.title} | ${n.body}`))
  return seen
}
