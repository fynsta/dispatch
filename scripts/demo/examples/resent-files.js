async ({ sleep, until, $, click, rightClick, pointAt, row, shot }) => {
  const seen = []
  await until('the inbox', () => row(/maths camp/), 10000)
  await click(row(/maths camp/))
  const card = await until('the PDF card', () => [...document.querySelectorAll('.reader .file-card')].find((c) => /Membership/.test(c.title)))
  await until('the folded repeat', () => $('.reader [aria-label="Show repeated text"]'))
  await sleep(800)
  seen.push(`cards: ${[...document.querySelectorAll('.reader .file-card')].map((c) => `${c.querySelector('.file-kind')?.textContent} ${c.title}`).join(' | ')}`)
  seen.push(`repeat shown: ${/selection exam/.test($('.reader section.reader-message:last-of-type')?.textContent ?? '')}`)
  await shot('folded')

  await pointAt(card)
  await sleep(600)
  seen.push(`hover title: ${card.title}`)
  await rightClick(card)
  await until('the menu', () => $('.context-menu-about'))
  await sleep(500)
  seen.push(`menu: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent).join(', ')}; about: ${$('.context-menu-about').textContent}`)
  await shot('menu')
  return seen
}
