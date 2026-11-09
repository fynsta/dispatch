// A conversation opens at its newest message, below the folded ones before it, also from far down the inbox.
async ({ sleep, $, say, click, row, keydown, press }) => {
  const seen = []
  // Each list and reader scrolls in a page of its own.
  const pane = (el) => el.closest('.kept-page')
  const where = () => {
    const focused = $('section.reader-message[data-focused]') ?? $('section.reader-message')
    if (!focused) return 'no reader'
    const box = pane(focused)
    const top = Math.round(focused.getBoundingClientRect().top - box.getBoundingClientRect().top)
    return `reader at ${Math.round(box.scrollTop)} of ${box.scrollHeight - box.clientHeight}, the newest message ${top} from the top in ${box.clientHeight}`
  }
  // Where the reader is in the first frame it is painted in.
  let painted = null
  ;(function watch() {
    if (painted === null && $('section.reader-message[data-focused]')) painted = where()
    requestAnimationFrame(watch)
  })()

  await sleep(1500)
  await say('A conversation of twelve, far down the inbox')
  row(/Mietwohnung/).scrollIntoView({ block: 'end' })
  await sleep(800)
  seen.push(`list at ${Math.round(pane(row(/Mietwohnung/)).scrollTop)}`)
  // The conversation takes a moment to arrive, so the reader opens when it does rather than on the click.
  const fetched = window.fetch
  window.fetch = (url, init) => (String(url).includes('/api/conversation') ? new Promise((done) => setTimeout(done, 1500)).then(() => fetched(url, init)) : fetched(url, init))
  await click(row(/Mietwohnung/))
  await sleep(2500)
  window.fetch = fetched
  seen.push(`first painted: ${painted}`)
  seen.push(`opened: ${where()}`)
  await say('It opens at the newest message', 2400)

  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1000)
  row(/Update 30/).scrollIntoView({ block: 'end' })
  await sleep(500)
  await click(row(/Update 30/))
  await sleep(2000)
  seen.push(`a single message: ${where()}`)
  await say('A single message opens at its top', 2000)
  return seen
}
