// The Settings window: every section in the list down the side, the section's title and × staying put as it scrolls,
// and a line between one setting and the next.
async ({ sleep, $, say, press, keydown, click, typeIn, act }) => {
  const seen = []
  const body = () => $('.settings-body')
  const picked = () => $('[role=tab][aria-selected=true]')?.textContent.trim()
  const fits = () => {
    const list = $('.settings-sections')
    return list.scrollHeight <= list.clientHeight ? 'every section shows' : 'the sections scroll'
  }
  const title = () => Math.round($('.settings-body h2').getBoundingClientRect().top - body().getBoundingClientRect().top)

  await say('Settings', 1400)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(800)
  seen.push(`opened on ${picked()}: ${fits()}`)
  await say('Every section in the list, down to Advanced', 2200)
  await say('A line between one setting and the next', 2200)
  for (const _ of [1, 2]) {
    await press('↓', () => keydown(document.activeElement, 'ArrowDown'))
    await sleep(700)
  }
  seen.push(`↓ ↓: ${picked()}, ${document.querySelectorAll('.settings-body > * > div.stacked, .settings-body > * > .switch').length} settings`)

  await click($('#settings-writing'))
  await sleep(700)
  await say('Scrolled, the title and × stay at the top')
  await act(async () => {
    for (let y = 0; y <= 600; y += 20) {
      body().scrollTo({ top: y, behavior: 'instant' })
      await sleep(25)
    }
  })()
  await sleep(1200)
  const close = $('.sheet.settings > .close').getBoundingClientRect()
  seen.push(`Writing scrolled ${body().scrollTop}px: title ${title()}px from the top, × at ${Math.round(close.top)},${Math.round(close.right)}`)
  await sleep(800)

  await say('Search finds a setting in its section')
  await typeIn($('.settings-nav .sheet-search input'), 'undo')
  await sleep(600)
  await press('↵', () => keydown($('.settings-nav .sheet-search input'), 'Enter'))
  await sleep(1500)
  seen.push(`search “undo”: ${picked()}`)

  await say('')
  return seen
}
