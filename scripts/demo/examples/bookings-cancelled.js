// Mail that cancels a booking shows what it cancels on its card: TAP's flights, written "Flight Nr. 238" without the
// airline's code, and Trip.com's train, whose PIN is no code to copy.
async ({ sleep, until, $, click, press, keydown, row, shot }) => {
  const seen = []
  const cards = () => [...document.querySelectorAll('.flight-stub, .booked')].map((c) => c.getAttribute('aria-label'))

  try {
    await until('the mail', () => row(/Cancel confirmation/) && row(/Booked tickets canceled/))
    await click(row(/Cancel confirmation/))
    await until('the cancelled flight', () => $('.flight-stub-cancelled'))
    await sleep(800)
    seen.push(`flights: ${cards().join(' | ')}`)
    await shot('flight-cancelled')

    await press('U', () => keydown(document.body, 'u'))
    await until('the train mail', () => row(/Booked tickets canceled/))
    await click(row(/Booked tickets canceled/))
    await until('the cancelled train', () => $('.booked-cancelled'))
    await sleep(800)
    seen.push(`train: ${cards().join(' | ')}`, `code card: ${Boolean($('.code-card, [aria-label="Code"]'))}`)
    await shot('train-cancelled')
  } catch (e) {
    seen.push(`failed: ${e.message}`, `cards: ${cards().join(' | ') || 'none'}`)
  }
  return seen
}
