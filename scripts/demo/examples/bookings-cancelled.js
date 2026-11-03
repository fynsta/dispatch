// Mail that cancels a booking shows what it cancels on its card: TAP's flights, written "Flight Nr. 238" without the
// airline's code, and Trip.com's train, whose PIN is no code to copy.
async ({ sleep, $, click, press, keydown, row, shot }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const cards = () => [...document.querySelectorAll('.flight-stub, .booked')].map((c) => c.getAttribute('aria-label'))

  try {
    await until(() => row(/Cancel confirmation/) && row(/Booked tickets canceled/))
    await click(row(/Cancel confirmation/))
    await until(() => $('.flight-stub-cancelled'))
    await sleep(800)
    seen.push(`flights: ${cards().join(' | ')}`)
    await shot('flight-cancelled')

    await press('U', () => keydown(document.body, 'u'))
    await until(() => row(/Booked tickets canceled/))
    await click(row(/Booked tickets canceled/))
    await until(() => $('.booked-cancelled'))
    await sleep(800)
    seen.push(`train: ${cards().join(' | ')}`, `code card: ${Boolean($('.code-card, [aria-label="Code"]'))}`)
    await shot('train-cancelled')
  } catch (e) {
    seen.push(`failed: ${e.message}`, `cards: ${cards().join(' | ') || 'none'}`)
  }
  return seen
}
