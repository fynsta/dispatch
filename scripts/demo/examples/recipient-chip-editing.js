// Recipients as chips: Tab completes and stays in the field, chips are selected with ←, moved with ⌥ and the arrows or
// by dragging, edited in place with a double-click, and moved to another field from their menu.
async ({ sleep, $, say, press, keydown, typeIn, click, rightClick, pointAt, field, recipients, act }) => {
  const seen = []
  const fields = () => ['To', 'Cc', 'Bcc'].map((f) => `${f}: ${recipients(f)}`).join(' | ')
  const chip = (name) => [...document.querySelectorAll('.composer .recipient')].find((c) => c.querySelector('.recipient-name')?.textContent === name)
  const here = (key, modifiers) => keydown(document.activeElement, key, modifiers)

  await say('Recipients as chips', 1600)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(600)
  await click($('.composer .field .link'))

  await say('Tab completes a suggestion and stays in the field')
  await typeIn(field('To'), 'soph')
  await sleep(500)
  await press('Tab', () => here('Tab'))
  await typeIn(field('To'), 'luk')
  await sleep(500)
  await press('Tab', () => here('Tab'))
  seen.push(`after Tab twice: ${fields()}`)
  await click(field('Cc'))
  for (const name of ['mor', 'clara', 'ines']) {
    await typeIn(field('Cc'), name)
    await sleep(400)
    await press('Tab', () => here('Tab'))
  }
  seen.push(`filled: ${fields()}`)

  await say('← selects a chip, ⌥↓ moves it to the field below')
  await click(field('To'))
  await press('←', () => here('ArrowLeft'))
  seen.push(`selected: ${document.activeElement.textContent}`)
  await press('⌥↓', () => here('ArrowDown', { altKey: true }))
  seen.push(`after ⌥↓: ${fields()}`)
  await sleep(600)

  await say('⌥← and ⌥→ change the order')
  await click(field('Cc'))
  await press('←', () => here('ArrowLeft'))
  await press('⌥←', () => here('ArrowLeft', { altKey: true }))
  await press('⌥←', () => here('ArrowLeft', { altKey: true }))
  seen.push(`after ⌥← twice: ${fields()}`)

  await say('Double-click to change the name or the address')
  await act(async () => {
    const ines = chip('Ines Varela')
    await pointAt(ines, 500)
    ines.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    await sleep(700)
  })()
  await typeIn(document.activeElement, 'Ines Varela-Ruiz', 60)
  await press('Tab', () => here('Tab'))
  await typeIn(document.activeElement, 'ines.varela@test.local', 40)
  await sleep(400)
  await press('↵', () => here('Enter'))
  seen.push(`after editing: ${fields()}`)
  await sleep(800)

  await say('Its menu moves it to any field')
  await rightClick(chip('Clara Henning-Rau'))
  await sleep(900)
  await click([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent.startsWith('Move to Bcc')))
  seen.push(`after Move to Bcc: ${fields()}`)
  await sleep(800)

  await say('Or drag it where it goes')
  await act(async () => {
    const from = chip('Sophie Brandt')
    const to = chip('Lukas Meier')
    const data = new DataTransfer()
    await pointAt(from, 400)
    from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }))
    await pointAt(to, 700)
    to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }))
    await sleep(600)
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }))
    await pointAt(null)
  })()
  seen.push(`after dragging Sophie before Lukas: ${fields()}`)
  await sleep(1500)
  await say('')
  return seen
}
