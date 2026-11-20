// An invitation sent to another of the account's addresses, one it sends as: Yes answers from that address, as the
// organizer invited it (the answer reaching Mailpit says from whom).
async ({ sleep, until, $, say, click, row }) => {
  const seen = []
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  await until('the invitation row', () => row(/Pitch Night rehearsal/)).catch(() => null)
  await say('Lena invited Mila’s Fieldwork address, which the account sends as', 2200)
  await click(row(/Pitch Night rehearsal/))
  await until('the invitation card', () => $('.invite')).catch(() => null)
  await sleep(1200)
  seen.push(`card: ${text('.invite')}`)
  await say('Yes answers from that address, the one Lena invited', 1400)
  await click([...document.querySelectorAll('.invite-answers button')].find((b) => /Yes/.test(b.textContent)))
  await until('the answer', () => $('.invite-answers button[aria-pressed=true]')).catch(() => null)
  await sleep(2400)
  seen.push(`answered: ${text('.invite')}`)
  await say('')
  return seen
}
