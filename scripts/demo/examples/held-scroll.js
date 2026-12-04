async ({ sleep, $, say, keydown, click, row }) => {
  const seen = []
  await click(row(/Minutes of the planning day/))
  await sleep(1500)
  const reader = $('.reader').parentElement
  async function hold(label, key, presses) {
    await say(`Holding ${label}`)
    const at = []
    for (let i = 0; i < presses; i++) {
      keydown(document.body, key, { shiftKey: true, repeat: i > 0 })
      await sleep(33)
      if (i % 5 === 4) at.push(Math.round(reader.scrollTop))
    }
    await sleep(600)
    seen.push(`${label} held for ${presses} repeats: ${at.join(', ')}; settled at ${Math.round(reader.scrollTop)}`)
  }
  await hold('⇧↓', 'ArrowDown', 45)
  await hold('⇧↑', 'ArrowUp', 20)
  await say('')
  return seen
}
