// An event's notes without the block Teams or Meet adds to join: how to dial in shows apart, each number copied with a
// click, and notes written as HTML show formatted, in the view and in the editor, which keeps the block once they change.
async ({ sleep, $, say, press, keydown, click, typeIn }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  const eventNamed = (re) => [...document.querySelectorAll('.week .event, .day .event')].find((e) => re.test(e.querySelector('.event-title')?.textContent ?? ''))
  const notes = (scope) => $(`${scope} .notes .rich-text`)
  const dialIn = () => [...document.querySelectorAll('.event-dial-in :is(button, a)')].map((n) => n.textContent.trim())

  await press('G C', () => (key('g'), key('c')))
  await until('the planning', () => eventNamed(/Quarterly planning/))
  await say('A Teams meeting, whose notes Teams filled with its block to join', 2200)
  await click(eventNamed(/Quarterly planning/))
  await until('the event', () => notes('.event-detail'))
  seen.push(`planning notes: ${notes('.event-detail').textContent}`)
  seen.push(`planning dial-in: ${dialIn().join(' | ')}`)
  await say('The notes show what Jonas wrote; how to dial in is a line of its own', 3200)
  const passcode = [...document.querySelectorAll('.event-dial-code')].find((b) => /Passcode/.test(b.textContent))
  await click(passcode)
  await until('the passcode copied', () => /Copied/.test(passcode.textContent))
  seen.push(`after clicking the passcode: ${passcode.textContent}`)
  await say('A click copies a number', 2000)

  await click(eventNamed(/Design review/))
  await until('the review', () => /onboarding flow/.test(notes('.event-detail')?.textContent ?? ''))
  seen.push(`review notes: ${notes('.event-detail').innerHTML}`)
  seen.push(`review dial-in: ${dialIn().join(' | ')}`)
  await say('Notes written with formatting in Google Calendar keep it', 3000)

  await press('E', () => key('e'))
  await until('the editor', () => notes('.event-editor'))
  await say('…in the editor too, without Meet’s block', 2400)
  const field = notes('.event-editor')
  field.focus()
  field.setSelectionRange(field.value.length, field.value.length)
  await typeIn(field, '\nBring **printed** mockups.')
  seen.push(`editor notes: ${field.value}`)
  await sleep(800)
  await press('⌘↵', () => keydown($('.event-editor'), 'Enter', { metaKey: true }))
  await until('the editor to close', () => !$('.event-editor'))
  await until('the saved notes', () => /printed/.test(notes('.event-detail')?.textContent ?? ''))
  seen.push(`saved notes: ${notes('.event-detail').innerHTML}`)
  seen.push(`saved dial-in: ${dialIn().join(' | ')}`)
  await say('Saved, with Meet’s block kept after the notes', 2800)
  await sleep(1500)
  return seen
}
