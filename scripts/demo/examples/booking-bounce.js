// An invitation a booking sent that came back: someone books through the booking link with test@test.com, and the mail
// that came back says the booking sent it, not the user, with Show in calendar and Cancel booking.
async ({ sleep, $, say, click, button, row, servers, guest, showPage }) => {
  const seen = []
  const text = (selector) => $(selector)?.innerText.replace(/\s+/g, ' ').trim() ?? `no ${selector}`
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const key = (k, modifiers) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...modifiers }))
  const cmd = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }

  try {
    // Linked to a Dispatch server with a public address, as Settings → Server does (booking.js films it).
    key(',', cmd)
    await until(() => $('#settings-server'))
    $('#settings-server').click()
    await until(() => document.querySelectorAll('.server-settings input').length >= 2)
    const [address, token] = document.querySelectorAll('.server-settings input')
    const set = (el, v) => (Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v), el.dispatchEvent(new Event('input', { bubbles: true })))
    set(address, servers.dispatch.url)
    set(token, servers.dispatch.token)
    button(/Link this (Mac|computer)/).click()
    await until(() => /Linked to/.test(text('.server-settings')))
    set($('.server-public input'), servers.dispatch.url)
    button(/^Save$/).click()
    await until(() => /answers there/.test(text('.server-settings')))
    await until(() => $('#settings-booking'))
    $('#settings-booking').click()
    await until(() => $('.booking-link code'))
    const link = text('.booking-link code')
    key('Escape')
    await sleep(600)

    await say('Someone books through your booking link…', 1600)
    let saw = await guest({ go: link })
    await showPage(saw)
    await sleep(1200)
    saw = await guest({ click: '.days a.chip' })
    saw = await guest({ click: '.times a.chip:nth-child(2)' })
    saw = await guest({ fill: { 'input[name="name"]': 'Test', 'input[name="address"]': 'test@test.com' } })
    await showPage(saw)
    await say('…and gives test@test.com', 2200)
    saw = await guest({ click: 'form.book button[type="submit"]' })
    seen.push(`booked: ${saw.text.replace(/\s+/g, ' ').trim()}`)
    await showPage(saw)
    await sleep(1600)
    await showPage(null)
    await sleep(2500)

    await say('The invitation comes back: you never sent it', 2000)
    await click(row(/Delivery Status Notification/))
    await until(() => /booked/.test(text('.bounce')), 20000)
    seen.push(`card: ${text('.bounce')}`)
    await say('Dispatch says a booking through your link sent it', 3200)
    await click(button(/Cancel booking/))
    await sleep(800)
    seen.push(`asking: ${[...document.querySelectorAll('.bounce-actions button')].map((b) => b.textContent).join(', ')}`)
    await say('Cancel booking asks first', 1600)
    await click(button(/^Cancel it$/))
    await until(() => /cancelled/.test(text('.bounce')), 20000)
    seen.push(`after: ${text('.bounce')}`)
    await say('…and the meeting leaves your calendar', 2600)
    key('g')
    key('c')
    await sleep(2500)
    seen.push(`in the calendar: ${[...document.querySelectorAll('.event-title')].map((e) => e.textContent).filter((t) => /Test/.test(t)).join(', ') || 'no booking'}`)
    await say('')
  } catch (e) {
    seen.push(`failed: ${e.message}`)
  }
  return seen
}
