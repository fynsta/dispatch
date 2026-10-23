// Send, Esc and Discard close the composer at once, and saving to Drafts shows only as a faint mark beside Discard.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, field, top, pointAt }) => {
  const seen = []
  const mark = () => $('.composer-foot .draft-mark')?.getAttribute('aria-label') ?? 'no mark'
  const words = () => $('.composer-foot .muted')?.textContent ?? 'no words'
  const open = () => ($('.composer') ? 'composer open' : 'composer closed')
  const toast = () => $('[role=status]')?.textContent ?? 'no toast'
  const until = async (what, test, ms = 8000) => {
    for (let waited = 0; waited < ms; waited += 50) {
      if (test()) return true
      await sleep(50)
    }
    seen.push(`never saw ${what}`)
  }
  const write = async (subject, text) => {
    await press('C', () => keydown(document.body, 'c'))
    await sleep(500)
    await typeIn(field('To'), 'anna@test.local')
    await typeIn(field('Subject'), subject)
    await typeIn(top(), text, 32)
  }

  await say('Writing a message', 1400)
  await write('Lunch on Friday?', 'Hi Anna,\n\nshall we try the new place on Friday?')
  await say('Saving to Drafts shows as a faint mark, no words', 1600)
  await until('saving', () => mark() !== 'no mark')
  seen.push(`while saving: ${mark()}, ${words()}`)
  await until('saved', () => mark() === 'Saved')
  seen.push(`once saved: ${mark()}, ${words()}`)
  await pointAt($('.composer-foot .draft-mark'))
  await say('Its tip says where it went', 1800)
  await pointAt(null)

  await typeIn(field('Subject'), ' Around one', 40)
  await say('Send, straight after typing more', 1400)
  await click(button(/^Send/))
  seen.push(`right after Send: ${open()}`)
  await say('It closes at once, with Undo while it goes', 2400)
  await sleep(6500)

  await say('Esc closes at once too, and saves after', 1600)
  await write('Notes for Monday', 'A few thoughts before the meeting.')
  await press('Esc', () => keyHere('Escape'))
  seen.push(`right after Esc: ${open()}`)
  await until('the saved toast', () => toast().startsWith('Saved to Drafts'))
  seen.push(`then: ${toast()}`)
  await sleep(1800)

  await say('So does Discard', 1400)
  await write('Never mind', 'Scratch that.')
  await click($('.composer-foot button[aria-label="Discard"]'))
  await sleep(600)
  await click([...document.querySelectorAll('[role=alertdialog] button')].find((b) => /Discard/.test(b.textContent)))
  seen.push(`right after Discard: ${open()}`)
  await sleep(1500)
  return seen
}
