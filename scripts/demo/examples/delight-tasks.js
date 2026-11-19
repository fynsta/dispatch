// Clicking Done with the mouse a third time teaches its key; marking mail unread bumps Mail's count on the rail; a ticked
// task pops, stays a moment, then slides into Done, and ticking the last of today says all is done.
async ({ sleep, $, say, press, keydown, pointAt, row }) => {
  const seen = []
  const body = document.body
  const toast = () => $('.toast')?.textContent ?? 'none'
  const tasks = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
  const wait = async (check, timeout = 30000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return true
    return false
  }
  const clickDone = async () => {
    const first = $('.rows > .list-row')
    await pointAt(first)
    await sleep(300)
    const done = first.querySelector('.quick button')
    await pointAt(done)
    await sleep(400)
    done.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await sleep(700)
  }

  await wait(() => row(/Lunch on Friday/))
  await say('Done, clicked with the mouse…', 1400)
  await clickDone()
  await clickDone()
  await say('…a third time', 1000)
  await clickDone()
  await pointAt(null)
  seen.push(`after the third click: ${toast()}`)
  await wait(() => /press/.test(toast()), 8000)
  seen.push(`then: ${toast()}`)
  await say('…says its key, once', 3000)

  await say('A count going up bumps on the rail', 1200)
  const counts = [$('.section-rail-badge')?.textContent ?? '0']
  const bumps = []
  const watch = new MutationObserver(() => {
    const badge = $('.section-rail-badge')
    if ((badge?.textContent ?? '0') !== counts.at(-1)) counts.push(badge?.textContent ?? '0')
    if (badge?.classList.contains('bumping') && bumps.at(-1) !== badge.textContent) bumps.push(badge.textContent)
  })
  watch.observe(document.querySelector('.section-rail'), { subtree: true, attributes: true, childList: true, characterData: true })
  await press('K', () => keydown(body, 'k'))
  seen.push(`picked: ${$('.rows > .list-row[data-selected] .subject')?.textContent}`)
  await press('⇧U', () => keydown(body, 'U', { shiftKey: true }))
  await sleep(2500)
  watch.disconnect()
  seen.push(`Mail's count went ${counts.join(' → ')}, bumping at ${bumps.join(', ') || 'none'}`)
  await sleep(1200)

  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await wait(() => tasks().length)
  await sleep(800)

  seen.push(`today: ${tasks().join(' | ')}`)
  await say('A ticked task stays a moment, then goes to Done', 1200)
  await press('E', async () => {
    keydown(body, 'e')
    await sleep(60)
    seen.push(`just after E: ${tasks().join(' | ')}, popping: ${Boolean($('.tick.popping'))}`)
  })
  await wait(() => tasks().length === 1)
  seen.push(`after: ${tasks().join(' | ')}`)
  await sleep(800)
  await press('E', () => keydown(body, 'e'))
  await wait(() => $('.empty'))
  seen.push(`empty: ${$('.empty')?.textContent}, emptied: ${$('.empty-art')?.classList.contains('emptied')}`)
  await say('All done for today', 3000)
  await say('')
  return seen
}
