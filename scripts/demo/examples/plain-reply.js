// A reply to plain-text mail quotes it as it was written: a line that starts 2. or #, or words between stars or
// underscores, stay as they are, in the composer and in what goes out.
async ({ sleep, say, press, keydown, keyHere, typeIn, click, row, top, body, sent }) => {
  const seen = []
  const quoted = () => document.querySelector('.composer blockquote')
  const formatted = () => [...(quoted()?.querySelectorAll('ol, ul, h1, h2, h3, em, strong') ?? [])].map((e) => e.tagName.toLowerCase())

  await say('A plain-text message with numbers, stars and underscores', 2400)
  await click(row(/Termin im Mai/))
  await sleep(1400)
  await say('R replies, quoting it…')
  await press('R', () => keydown(document.body, 'r'))
  await sleep(1000)
  seen.push(`quote shows: ${JSON.stringify(quoted()?.innerText)}`)
  seen.push(`formatted in the quote: ${formatted().join(', ') || 'nothing'}`)
  await say('…just as it was written: no list, heading or italics', 2800)
  await typeIn(top(), 'Passt, bis dann!')
  seen.push(`Markdown: ${JSON.stringify(body().value)}`)
  await say('It goes out as plain text, as it came')
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await sent()
  await say('')
  return seen
}
