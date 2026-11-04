// A booking's flights show what mail that came after says became of them: a new time beside the old one struck through,
// a flight cancelled, and the mail that says so, which opens from the card. Neither later mail has been opened.
async ({ sleep, $, say, press, keydown, click, row, pointAt }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const card = () => $('.flight-stubs')
  const lines = () => [...document.querySelectorAll('.flight-stubs .flight-stub, .flight-stubs .booked-mail')].map((l) => l.innerText.replace(/\s+/g, ' ').trim())
  const back = () => press('U', () => keydown(document.body, 'u'))

  try {
    await until(() => row(/Hong Kong is booked/) && row(/Rome is booked/) && row(/Schedule Has Changed/) && row(/Cancellation/))
    await sleep(1500)

    await say('A booking from three weeks ago', 2000)
    await click(row(/Hong Kong is booked/))
    await until(() => card() && $('.flight-stubs .booked-mail'))
    seen.push(`booking: ${lines().join(' | ')}`)
    await pointAt($('.flight-stub .booked-now'))
    await say('Mail since moved its landing: the old time struck through, the new beside it', 3600)
    await pointAt($('.flight-stubs .booked-mail .mail-card'))
    await say('The mail that says so opens from the card', 2400)
    await click($('.flight-stubs .booked-mail .mail-card'))
    // The change mail's own card, with what it changed and the booking it changed.
    await until(() => card() && /Changed from/i.test(lines().join()))
    seen.push(`opened the change mail, its card: ${lines().join(' | ')}`)
    await pointAt($('.flight-stub-moved'))
    await say('The change mail shows what it changed, and links the booking', 3000)
    await pointAt(null)
    await sleep(1000)
    await back()
    await sleep(800)

    await say('A flight cancelled since', 2000)
    await click(row(/Rome is booked/))
    await until(() => card() && $('.flight-stub-cancelled'))
    seen.push(`cancelled: ${lines().join(' | ')}`)
    await pointAt(card())
    await say('Its card says so, and links the cancellation', 3000)
    await pointAt(null)
    await sleep(1500)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `rows: ${[...document.querySelectorAll('.list-row')].map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 60)).join(' / ')}`, `card: ${lines().join(' | ') || 'none'}`)
  }
  return seen
}
