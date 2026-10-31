// A file dragged over the window and out again through a message's text, or a reply's quote, takes its hint with it.
async ({ sleep, $, say, press, keydown, click, dragFile }) => {
  const seen = []
  const hint = () => $('.files-over')?.textContent ?? 'no hint'
  const lit = () => ($('.composer')?.classList.contains('taking-files') ? 'draft lit' : 'draft not lit')

  await click($('.list-row'))
  await sleep(1500)
  await say('A file dragged over the window, across the message, and away…', 300)
  await dragFile('package.json', [$('.sidebar-list'), $('iframe.mail')], 'leave')
  seen.push(`left through the message: ${hint()}`)
  await say('…takes the hint with it', 1500)

  await press('R', () => keydown(document.body, 'r'))
  await sleep(1200)
  await click($('.quoted button[aria-expanded="false"]'))
  await sleep(1200)
  await say('The same over a reply’s quote…', 300)
  await dragFile('package.json', [$('.composer-head'), $('.composer iframe')], 'leave')
  seen.push(`left through the quote: ${lit()}`)
  await say('…and dropped on it, it is attached', 300)
  await dragFile('package.json', [$('.composer-head'), $('.composer iframe')])
  await sleep(800)
  seen.push(`dropped on the quote: ${$('.composer').textContent.includes('package.json') ? 'package.json attached' : 'nothing attached'}, ${lit()}`)
  await say('')
  return seen
}
