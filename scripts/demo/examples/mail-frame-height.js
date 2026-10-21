// An HTML mail's frame is as tall as the mail, however the width it is shown at changes: hiding or showing the sidebar
// rewraps the mail's text, and its frame grows or shrinks with it, never scrolling inside.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const sidebar = () => press('⌃⌘S', () => keydown(document.body, 's', { metaKey: true, ctrlKey: true }))
  const measure = (when) => {
    const frame = $('iframe.mail')
    const mail = frame.contentDocument.documentElement.offsetHeight
    seen.push(`${when}: frame ${frame.clientWidth}×${frame.clientHeight}, mail ${mail} tall, ${mail > frame.clientHeight ? `scrolls inside by ${mail - frame.clientHeight}px` : `${frame.clientHeight - mail}px blank below`}`)
  }

  await say('⌃⌘S hides the sidebar')
  await sidebar()
  await say('A long HTML mail', 800)
  await click(row(/Security alert/))
  await sleep(1800)
  measure('wide')
  await say('Its frame is as tall as the mail', 2200)

  await say('⌃⌘S shows the sidebar: the mail is narrower, so taller')
  await sidebar()
  await sleep(1200)
  measure('narrow')
  await say('The frame grew with it: no scrollbar of its own', 2400)

  await say('⌃⌘S again: wider, so shorter')
  await sidebar()
  await sleep(1200)
  measure('wide again')
  await say('The frame shrank with it, no blank below', 2400)

  await say('Down to the end of the mail')
  $('iframe.mail').scrollIntoView({ block: 'end', behavior: 'smooth' })
  await sleep(1800)
  await say('All of it in the conversation’s own scroll', 2200)
  await say('')
  return seen
}
