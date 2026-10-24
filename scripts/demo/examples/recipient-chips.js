// Recipients show as chips: a comma or semicolon makes one of the address typed, addresses pasted between semicolons or
// on lines each become one, one that isn't an address is marked, ⌫ takes the last away and a double-click changes one.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, pointAt, paste, setValue, field, top, act }) => {
  const seen = []
  const chips = (name) => [...field(name).parentElement.querySelectorAll('.recipient')].map((c) => `${c.querySelector('.recipient-name').textContent}${c.hasAttribute('aria-invalid') ? ' (marked)' : ''}`)
  const chip = (text) => [...document.querySelectorAll('.composer .recipient')].find((c) => c.querySelector('.recipient-name').textContent === text)
  const to = () => `${chips('To').join(' | ')} [${field('To').value}]`

  await say('Recipients show as chips', 1800)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@test.local,', 60)
  await sleep(400)
  await say('A semicolon separates them as a comma does')
  await typeIn(field('To'), 'ben@test.local;', 60)
  await sleep(600)
  seen.push(`typed: ${to()}`)

  await say('A list pasted from Outlook or a spreadsheet: one chip each')
  await act(async () => {
    paste(field('To'), { 'text/plain': 'carla@test.local; max@test.lcoal;\nlena@test.local\njonas@' })
    await sleep(1600)
  })()
  seen.push(`pasted: ${to()}`)
  await say('One that isn’t an address is marked', 2200)
  await say('⌫ in the empty field takes the last one away')
  await press('⌫', () => keydown(field('To'), 'Backspace'))
  await sleep(800)
  seen.push(`after ⌫: ${to()}`)

  await say('A typo: double-click the chip to change it')
  await pointAt(chip('max@test.lcoal'))
  await act(async () => {
    chip('max@test.lcoal').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await sleep(900)
  })()
  seen.push(`editing: ${to()}`)
  await pointAt(null)
  await act(async () => {
    setValue(field('To'), 'max@test.lo', 11)
    await sleep(300)
  })()
  await typeIn(field('To'), 'cal,', 120)
  await sleep(600)
  seen.push(`changed: ${to()}`)

  await typeIn(field('Subject'), 'Offsite agenda', 40)
  await sleep(300)
  seen.push(`away from To: ${to()}`)
  await typeIn(top(), 'Hi all,\n\nhere is the plan for the offsite.', 28)
  await say('And it sends to all five')
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  // Sending waits five seconds, in which Z takes it back.
  await sleep(6500)
  await say('')
  return seen
}
