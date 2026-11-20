// Drafts counts a message being written as soon as it is saved, and still after Esc closes the composer.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, field, top }) => {
  const seen = []
  const drafts = () => [...document.querySelectorAll('.sidebar button')].find((b) => b.querySelector('.name')?.textContent === 'Drafts')
  const count = () => Number(drafts()?.querySelector('.count')?.textContent ?? 0)
  // How long, in seconds of the page's clock, until Drafts counts `n`.
  const counted = async (n) => {
    const from = Date.now()
    await until('Drafts to count it', () => count() === n).catch(() => null)
    return `${count()} after ${((Date.now() - from) / 1000).toFixed(1)} s`
  }

  const before = count()
  seen.push(`Drafts at first: ${before}`)
  await say('Drafts counts what you write as soon as it is saved', 2000)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@test.local')
  await typeIn(field('Subject'), 'Offsite agenda')
  await typeIn(top(), 'Hi Anna,\n\nhere is a first go at the agenda.', 32)
  seen.push(`while writing, Drafts: ${await counted(before + 1)}`)
  await say('Saved two seconds after you stop typing', 2400)
  await typeIn(top(), ' More tomorrow.', 32)
  await press('Esc', () => keyHere('Escape'))
  seen.push(`after Esc, Drafts: ${await counted(before + 1)}`)
  await say('Esc keeps it, counted once', 2400)
  await sleep(3000)
  seen.push(`a while later, Drafts: ${count()}`)
  return seen
}
