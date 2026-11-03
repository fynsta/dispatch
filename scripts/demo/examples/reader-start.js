// A conversation opens at its newest message, below the folded ones before it, also from far down the inbox.
async ({ sleep, $, say, click, row, keydown, press }) => {
  const seen = []
  const main = () => $('main')
  const where = () => {
    const box = main().getBoundingClientRect()
    const focused = $('section.reader-message[data-focused]')
    const top = focused ? Math.round(focused.getBoundingClientRect().top - box.top) : '-'
    return `reader at ${Math.round(main().scrollTop)} of ${main().scrollHeight - main().clientHeight}, the newest message ${top} from the top in ${main().clientHeight}`
  }

  await sleep(1500)
  await say('A conversation of twelve, far down the inbox')
  row(/Mietwohnung/).scrollIntoView({ block: 'end' })
  await sleep(800)
  seen.push(`list at ${Math.round(main().scrollTop)}`)
  await click(row(/Mietwohnung/))
  await sleep(2500)
  seen.push(`opened: ${where()}`)
  await say('It opens at the newest message', 2400)

  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1000)
  row(/Update 30/).scrollIntoView({ block: 'end' })
  await sleep(500)
  await click(row(/Update 30/))
  await sleep(2000)
  seen.push(`a single message: reader at ${Math.round(main().scrollTop)}`)
  await say('A single message opens at its top', 2000)
  return seen
}
