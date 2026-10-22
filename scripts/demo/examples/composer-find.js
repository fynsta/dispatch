// Find and replace in the composer: ⌘F marks every match and goes through them, ⌘⌥F replaces one or all, ⌘Z takes it back.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, field, top }) => {
  const seen = []
  const count = () => $('.find-bar [aria-live]')?.textContent || 'nothing'
  const marked = () => [...document.querySelectorAll('.find-marks mark')].map((m) => (m.hasAttribute('data-current') ? `[${m.textContent}]` : m.textContent)).join(' ')
  const text = () => $('.composer .rich-text').value.split('\n\n').slice(0, 2).join(' / ')
  const finder = () => $('.find-bar input[aria-label="Find"]')
  const replacer = () => $('.find-bar input[aria-label="Replace with"]')

  await say('Find and replace in the composer', 1800)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@test.local')
  await typeIn(field('Subject'), 'Offsite plan')
  await typeIn(
    top(),
    'Hi Anna,\n\nthe offsite is on Thursday. We meet at nine on Thursday, lunch is at one, and on Thursday evening there is dinner by the river.\n\nSee you Thursday!',
    10,
  )
  await say('⌘F finds in what you are writing')
  await press('⌘F', () => keyHere('f', { code: 'KeyF', metaKey: true }))
  await typeIn(finder(), 'thursday', 90)
  seen.push(`⌘F "thursday": ${count()}, marked ${marked()}`)
  await say('Every match is marked, the one selected stronger', 2200)
  await say('↵ goes to the next, ⇧↵ back')
  await press('↵', () => keydown(finder(), 'Enter'))
  await sleep(500)
  await press('↵', () => keydown(finder(), 'Enter'))
  seen.push(`after ↵ ↵: ${count()}`)
  await sleep(500)
  await press('⇧↵', () => keydown(finder(), 'Enter', { shiftKey: true }))
  seen.push(`after ⇧↵: ${count()}`)
  await sleep(800)

  await say('⌘⌥F replaces too')
  await press('⌘⌥F', () => keydown(finder(), 'ƒ', { code: 'KeyF', metaKey: true, altKey: true }))
  await typeIn(replacer(), 'Friday', 90)
  await say('↵ replaces this one and goes to the next')
  await press('↵', () => keydown(replacer(), 'Enter'))
  seen.push(`after ↵ in Replace: ${count()}; text: ${text()}`)
  await sleep(1200)
  await say('⌥↵ replaces them all')
  await press('⌥↵', () => keydown(replacer(), 'Enter', { altKey: true }))
  seen.push(`after ⌥↵: ${count()}; text: ${text()}`)
  await say('…and ⌘Z takes it back', 1200)
  await press('Esc', () => keydown(replacer(), 'Escape'))
  await press('⌘Z', () => document.execCommand('undo'))
  seen.push(`after Esc and ⌘Z: bar ${$('.find-bar') ? 'open' : 'closed'}, composer ${$('.composer') ? 'open' : 'closed'}; text: ${text()}`)
  await sleep(2400)
  await say('')
  return seen
}
