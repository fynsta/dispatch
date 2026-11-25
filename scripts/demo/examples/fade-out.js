async ({ sleep, until, act, $, say, press, keydown, keyHere, typeIn, compose, field, top }) => {
  const seen = []
  const fading = (what) => {
    const watch = new MutationObserver((changes) => {
      const ghost = changes.flatMap((c) => [...c.addedNodes]).find((n) => n.classList?.contains('fading-out'))
      if (!ghost) return
      watch.disconnect()
      setTimeout(() => seen.push(`${what}: ${ghost.className} at opacity ${Number(getComputedStyle(ghost).opacity).toFixed(2)} after 80ms`), 80)
    })
    watch.observe(document.body, { childList: true })
  }

  await until('the list', () => $('.list-row'), 10000)
  await sleep(800)
  await say('⌘K opens the palette')
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await typeIn(document.activeElement, 'star', 80)
  await sleep(600)
  await say('Esc closes it, fading out')
  await act(async () => {
    fading('palette')
    await press('Esc', () => keyHere('Escape'))
    await sleep(900)
  })()
  await say('C writes a new message')
  await compose()
  await typeIn(field('To'), 'anna@test.local')
  await typeIn(field('Subject'), 'Friday')
  await typeIn(top(), 'See you at the river at noon.', 30)
  await sleep(500)
  await say('Esc closes the composer, fading out too')
  await act(async () => {
    fading('composer')
    await press('Esc', () => keyHere('Escape'))
    await sleep(1200)
  })()
  seen.push(`left behind: ${document.querySelectorAll('.fading-out').length}`)
  return seen
}
