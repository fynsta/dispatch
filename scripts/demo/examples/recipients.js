// A message to more people than fit on a line: each of To and Cc shows the names that fit and counts the rest, which
// unfolds that line alone; ⇧R unfolds them all.
async ({ sleep, $, say, press, keydown, click, pointAt, row }) => {
  const seen = []
  const line = (field) => [...document.querySelectorAll('.recipients-line')].find((e) => e.textContent.startsWith(`${field} `))
  const state = (field) => {
    const l = line(field)
    const shown = [...l.querySelectorAll('.recipients-person')].filter((p) => p.style.visibility !== 'hidden').length
    return `${field}: ${shown} names shown, button ${l.querySelector('.recipients-count')?.textContent ?? 'none'}, ${l.offsetHeight}px tall`
  }

  await say('A message to 12 people, copied to 11 more', 1800)
  await click(row(/Offsite in October/))
  await sleep(1200)
  seen.push(state('to'), state('cc'))
  await say('Each line shows the names that fit, and how many more')
  await pointAt(line('to').querySelectorAll('.recipients-person')[1].querySelector('button'))
  await say('Hovering a name shows its address', 2200)
  await pointAt(null)
  await click(line('to').querySelector('.recipients-count'))
  await sleep(600)
  seen.push(`after +N on To: ${state('to')}; ${state('cc')}`)
  await say('+N unfolds that line alone', 2400)
  await click(line('to').querySelector('.recipients-count'))
  await sleep(600)
  seen.push(`after Fewer: ${state('to')}`)
  await say('Fewer folds it again', 1800)
  await press('⇧R', () => keydown(document.body, 'R', { shiftKey: true }))
  await sleep(600)
  seen.push(`after ⇧R: ${state('to')}; ${state('cc')}`)
  await say('⇧R unfolds every line', 2400)
  await press('⇧R', () => keydown(document.body, 'R', { shiftKey: true }))
  await sleep(600)
  seen.push(`after ⇧R again: ${state('to')}; ${state('cc')}`)
  await say('…and folds them again', 1800)
  return seen
}
