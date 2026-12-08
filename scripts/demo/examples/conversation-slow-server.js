async ({ sleep, $, say, click, row, until, slowDown }) => {
  const seen = []
  const reader = () => ($('.reader')?.innerText ?? 'nothing').replace(/\s+/g, ' ').slice(0, 100)

  await until('the notification', () => row(/mouse buttons/))
  await sleep(2000)
  await slowDown({ searches: 20_000 })
  await say('Gmail turns slow to answer', 1800)
  await say('This notification answers an issue mail that never came here', 2400)
  await click(row(/mouse buttons/))
  await sleep(1500)
  seen.push(`after 1.5 s: ${reader()}`)
  await say('It opens without waiting for Gmail', 4000)
  seen.push(`after 5.5 s: ${reader()}`)
  return seen
}
