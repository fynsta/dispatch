// Settings → Shortcuts: a key given another, one moved from the shortcut that had it, a sequence for a command without a
// key, and then the new keys at work, in the hints and on the sheet ? shows.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, click }) => {
  const seen = []
  const keysOf = (label) => {
    const row = [...document.querySelectorAll('.key-row')].find((r) => r.firstElementChild.textContent === label)
    return [...(row?.querySelectorAll('button.key kbd') ?? [])].map((k) => k.textContent).join(', ') || 'none'
  }
  const button = (name) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent.trim() === name)
  const said = () => $('.key-said')?.textContent || '(nothing)'
  const hints = () => [...document.querySelectorAll('footer.hints span')].map((s) => s.textContent.trim()).join(' · ')
  // A key pressed while Settings waits for one, which waits a moment more for a second key of a sequence.
  const record = async (label, k, init) => {
    await press(label, () => keyHere(k, init))
    await sleep(700)
  }

  await say('Every shortcut can have other keys', 1600)
  await press('?', () => keydown(document.body, '?', { shiftKey: true }))
  await sleep(1200)
  await say('Change shortcuts, on the sheet ? shows, or in Settings')
  await click(button('Change shortcuts'))
  seen.push(`opened: ${$('[role=tab][aria-selected=true]')?.textContent.trim()}, done is ${keysOf('Done (archive)')}`)
  await sleep(1200)

  await say('Click a key, and press another in its place')
  await click(button('Change E for Done (archive)'))
  await sleep(500)
  await record('Y', 'y')
  seen.push(`done: ${keysOf('Done (archive)')}`)
  await sleep(1200)

  await say('A key another shortcut had moves over, and Settings says so')
  await click(button('Add a key to Star'))
  await sleep(500)
  await record('B', 'b')
  await click(button('Add a key to Snooze'))
  await sleep(400)
  await record('B', 'b')
  seen.push(`snooze: ${keysOf('Snooze')}, star: ${keysOf('Star')}; said: ${said()}`)
  await sleep(2400)

  await say('Two keys one after the other make a sequence, also for a command without a key')
  const find = $('input[type=search]')
  find.focus()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(find, 'filter')
  find.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(900)
  await click(button('Add a key to Filters'))
  await sleep(400)
  await press('G', () => keyHere('g'))
  await sleep(600)
  await press('F', () => keyHere('f'))
  await sleep(300)
  seen.push(`filters: ${keysOf('Filters')}`)
  await sleep(1600)

  await say('The new keys work at once, and the hints say them')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  seen.push(`footer: ${hints()}`)
  await press('Y', () => keydown(document.body, 'y'))
  await sleep(600)
  seen.push(`after Y: ${$('.toast')?.textContent ?? 'no toast'}`)
  await sleep(1400)
  await press('G F', () => (keydown(document.body, 'g'), keydown(document.body, 'f')))
  await sleep(1200)
  seen.push(`after G F: ${$('.sheet h2')?.textContent ?? 'nothing open'}`)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)

  await say('…and so does the sheet ? shows')
  await press('?', () => keydown(document.body, '?', { shiftKey: true }))
  const line = (label) => [...document.querySelectorAll('.shortcuts-line')].find((s) => s.firstElementChild.textContent === label)?.lastElementChild.textContent ?? `no ${label}`
  seen.push(`sheet: done ${line('Done (archive)')}, snooze ${line('Snooze')}, star ${line('Star')}`)
  await sleep(2600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await say('')
  return seen
}
