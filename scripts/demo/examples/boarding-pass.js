// A boarding pass attached to a mail as an Apple Wallet pass shows its flight in the card above the mail, though the
// mail's text says nothing of it.
async ({ sleep, until, $, say, click, row }) => {
  const seen = []
  const lines = () => [...document.querySelectorAll('.flight-stubs .flight-stub, .flight-stub-change, .flight-stubs .booked-foot')].map((l) => l.innerText.replace(/\s+/g, ' ').trim())

  await say('A boarding pass, attached as a Wallet pass', 1600)
  await click(row(/boarding pass/))
  await until('the flight card', () => $('.flight-stubs')).catch(() => null)
  await sleep(1500)
  seen.push(`text: ${$('.reader-message .plain')?.textContent.trim().slice(0, 80)}`)
  seen.push(`card: ${lines().join(' | ')}`)
  await say('Its flight shows above the mail', 3000)
  await say('')
  return seen
}
