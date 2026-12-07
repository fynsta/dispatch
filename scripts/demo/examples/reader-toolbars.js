async ({ sleep, $, keydown, until, click, shot }) => {
  const seen = []
  const radio = (text) => [...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === text)
  const heads = () => [...document.querySelectorAll('header.top')].map((h) => `${h.className}: ${h.querySelector('h1, .back-to-list')?.textContent ?? '—'}, ${h.querySelectorAll('button').length} buttons${h.querySelector('.position') ? `, ${h.querySelector('.position').textContent}` : ''}`).join(' | ')
  const readingPane = async (label) => {
    keydown(document.body, ',', { metaKey: true })
    await sleep(500)
    await click($('#settings-appearance'))
    await sleep(300)
    await click(radio(label))
    await sleep(400)
    keydown(document.body, 'Escape')
    await sleep(500)
  }

  keydown(document.body, 'o')
  await until('the reader', () => $('.reader'))
  await sleep(800)
  seen.push(`in place: ${heads()}`)
  await shot('in-place')

  keydown(document.body, 'Escape')
  await sleep(400)
  await readingPane('To the right of the list')
  keydown(document.body, 'Enter')
  await until('the reader beside', () => $('.split .reader'))
  await sleep(800)
  seen.push(`right: ${heads()}`)
  await shot('right')

  await readingPane('Below the list')
  await until('the reader below', () => $('.split.below .reader'))
  await sleep(800)
  seen.push(`below: ${heads()}`)
  await shot('below')
  return seen
}
