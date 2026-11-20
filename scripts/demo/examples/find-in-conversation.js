// ⌘F in the reader finds in the whole conversation: folded messages open, matches are marked in the plain text and in the
// HTML mail's frame alike, ↵ and ⇧↵ go from match to match, and Esc closes find before it leaves the conversation.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, row }) => {
  const seen = []
  const bar = () => $('.reader-find')
  const count = () => bar()?.querySelector('[aria-live]')?.textContent ?? 'no bar'
  const opened = () => document.querySelectorAll('.reader-message:not(.folded)').length
  // What is marked, in the page and in each frame, as the CSS Custom Highlight API holds it.
  const marked = () =>
    [document, ...[...document.querySelectorAll('iframe.mail')].map((f) => f.contentDocument)].flatMap((doc) =>
      [...(doc?.defaultView?.CSS?.highlights?.get('find-current') ?? [])].map((r) => `${doc === document ? 'page' : 'frame'}: “${r.toString()}”`),
    )

  await until('the row', () => row(/Offsite venue/), 10000).catch(() => null)
  await press('↵', () => keydown(document.body, 'Enter'))
  await until('the message', () => $('.reader-message'), 10000).catch(() => null)
  await sleep(1200)
  seen.push(`open: ${opened()} of ${document.querySelectorAll('.reader-message').length} messages`)
  await say('⌘F finds in the conversation', 1600)
  await press('⌘F', () => keydown(document.body, 'f', { metaKey: true, code: 'KeyF' }))
  await sleep(500)
  await typeIn(document.activeElement, 'budget', 120)
  await sleep(1500)
  seen.push(`"budget": ${count()}, ${opened()} open; current ${marked()}`)
  await say('Folded messages open, and HTML mail is searched too', 2200)
  await say('↵ goes to the next match')
  for (let i = 0; i < 3; i++) {
    await press('↵', () => keyHere('Enter'))
    await sleep(1100)
    seen.push(`↵: ${count()}; current ${marked()}`)
  }
  await say('⇧↵ goes back')
  await press('⇧↵', () => keyHere('Enter', { shiftKey: true }))
  await sleep(1100)
  seen.push(`⇧↵: ${count()}; current ${marked()}`)
  await say('Esc closes find, and the conversation stays')
  await press('Esc', () => keyHere('Escape'))
  await sleep(1000)
  seen.push(`Esc: bar ${bar() ? 'open' : 'closed'}, ${opened()} open, marked ${marked().length}`)
  await say('')
  return seen
}
