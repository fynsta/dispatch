// Scrolling down the inbox of 160 conversations: the next older ones are there before the end is reached, and the
// count beside an open conversation is of the whole inbox, not of what has loaded.
async ({ sleep, $, say, press, keydown, click, row, act }) => {
  const seen = []
  const rows = () => document.querySelectorAll('.list .list-row').length
  const position = () => $('.position')?.textContent.trim() ?? 'none'
  const scroller = () => $('.list').closest('main')
  // The spinner at the list's end, where the user can see it.
  const stalled = () => {
    const spinner = $('.list .end .spinner')
    if (!spinner) return false
    const box = spinner.getBoundingClientRect()
    const view = scroller().getBoundingClientRect()
    return box.top < view.bottom && box.bottom > view.top
  }

  await say('An inbox of 160 conversations', 1800)
  seen.push(`rows at first: ${rows()}`)
  await click(row(/#160/))
  await sleep(900)
  seen.push(`open conversation: ${position()}`)
  await say('The count is of the whole inbox')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(700)

  await say('Scrolling down steadily, as with a trackpad')
  let stalls = 0
  await act(async () => {
    for (let i = 0; i < 400; i++) {
      const main = scroller()
      if (main.scrollTop + main.clientHeight >= main.scrollHeight - 2 && !$('.list .end .spinner')) break
      if (stalled()) stalls++
      main.scrollTop += 60
      await sleep(40)
    }
  })()
  seen.push(`rows after scrolling: ${rows()}, steps with the spinner in sight: ${stalls}`)
  await say('The older ones were there before the end', 2200)
  return seen
}
