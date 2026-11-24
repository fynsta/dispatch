async ({ sleep, until, say, click }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const faces = () => [...document.querySelectorAll('.list .list-row')].map((r) => `${r.querySelector('.subject')?.textContent}: ${r.querySelector('.avatar img[src*="/api/feeds/"]') ? 'icon' : 'letters'}`)

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('Daring Fireball'), 10000).catch(() => null)
  await sleep(1500)
  await say('All feeds', 1000)
  await click(feedRow('All feeds'))
  await sleep(1800)
  seen.push(`rows: ${faces().join(' | ')}`)
  await say('Each item shows its feed’s icon', 2500)
  await click(feedRow('Six Colors'))
  await sleep(1500)
  seen.push(`Six Colors: ${faces().join(' | ')}`)
  await say('', 600)
  return seen
}
