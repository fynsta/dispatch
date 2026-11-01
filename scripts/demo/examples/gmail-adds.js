// A Google account's booking that came a few minutes ago asks before Add to calendar, as Gmail usually puts it in the
// calendar itself a little after the mail comes: where it has made events in the account's calendars, as the seed's
// table last week, which says "Events from Gmail" is on.
async ({ sleep, $, say, click, row, button, shot }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  try {
    await until(() => row(/Swapfiets/))
    await sleep(1000)
    await say('A booking that came a minute ago, on a Google account', 2400)
    await click(row(/Swapfiets/))
    await until(() => $('.booked-cards'))
    seen.push(`card: ${$('.booked-cards').innerText.replace(/\s+/g, ' ')}`)
    await say('Gmail puts it in the calendar a few minutes after', 2600)
    await click(button(/Add to calendar/))
    await until(() => $('[role="alertdialog"]'))
    seen.push(`asked: ${$('[role="alertdialog"]').innerText.replace(/\s+/g, ' ')}`)
    await shot('gmail-adds')
    await say('So Add to calendar asks first', 2600)
    await click(button(/^Cancel/))
    await until(() => !$('[role="alertdialog"]'))
    seen.push('cancelled: no dialog, nothing added')
    await say('Its calendar is checked every minute meanwhile', 2600)
    await sleep(1500)
  } catch (e) {
    seen.push(`failed: ${e.message}`)
  }
  return seen
}
