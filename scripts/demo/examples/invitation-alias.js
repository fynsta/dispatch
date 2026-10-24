// An invitation sent to another of the account's addresses, one it sends as: Yes answers from that address, as the
// organizer invited it (the answer reaching Mailpit says from whom).
async ({ sleep, $, say, click, row }) => {
  const seen = []
  const waitFor = async (test, timeout = 20000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  await waitFor(() => row(/Pitch Night rehearsal/))
  await say('Lena invited Mila’s Fieldwork address, which the account sends as', 2200)
  await click(row(/Pitch Night rehearsal/))
  await waitFor(() => $('.invite'))
  await sleep(1200)
  seen.push(`card: ${text('.invite')}`)
  await say('Yes answers from that address, the one Lena invited', 1400)
  await click([...document.querySelectorAll('.invite-answers button')].find((b) => /Yes/.test(b.textContent)))
  await waitFor(() => $('.invite-answers button[aria-pressed=true]'))
  await sleep(2400)
  seen.push(`answered: ${text('.invite')}`)
  await say('')
  return seen
}
