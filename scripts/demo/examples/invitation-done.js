// An invitation that is the whole conversation is done with once answered: No answers Lena, and the mail leaves the inbox.
async ({ sleep, $, say, click, row }) => {
  const seen = []
  const waitFor = async (test, timeout = 20000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  await waitFor(() => row(/AI-Workshop/))
  await say('Lena invited Mila to the AI-Workshop', 1800)
  await click(row(/AI-Workshop/))
  await waitFor(() => $('.invite'))
  await sleep(1200)
  seen.push(`card: ${text('.invite')}`)
  await say('Answering it is all this mail asks, so No marks it done too', 1600)
  await click([...document.querySelectorAll('.invite-answers button')].find((b) => /^No$/.test(b.textContent.trim())))
  seen.push(`left the inbox: ${await waitFor(() => !row(/AI-Workshop/))}`)
  await say('Lena has her answer, and the inbox moves on', 3600)
  seen.push(`still in the inbox: ${row(/Spring Cohort/) ? 'Spring Cohort applications' : 'nothing'}`)
  await say('')
  return seen
}
