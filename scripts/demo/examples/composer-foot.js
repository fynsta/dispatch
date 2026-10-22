// The buttons below a message are icons; resting the pointer on one shows its name and key.
async ({ sleep, $, say, press, keydown, typeIn, pointAt, field, top }) => {
  const seen = []
  const actions = () => [...document.querySelectorAll('.composer-foot .action')]
  const tip = () => $('.tooltip')?.textContent || 'no tip'

  await say('The buttons below a message are icons', 1800)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@test.local')
  await typeIn(field('Subject'), 'Slides')
  await typeIn(top(), 'Hi Anna,\n\nthe slides for Thursday are attached.', 25)
  seen.push(`buttons: ${actions().map((b) => b.getAttribute('aria-label')).join(', ')}`)
  await say('Resting on one shows what it does, and its key', 1400)
  for (const button of actions()) {
    await pointAt(button, 1300)
    seen.push(`${button.getAttribute('aria-label')}: ${tip()}`)
  }
  await pointAt(null)
  seen.push(`pointer gone: ${tip()}`)
  await sleep(1000)
  await say('')
  return seen
}
