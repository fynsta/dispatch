async ({ sleep, $, say, press, keyHere, typeIn, click, rightClick, menuItem, field, top, compose, fileOf, until }) => {
  const seen = []
  const viewer = () => $('.file-viewer')
  const viewing = () => viewer()?.querySelector('.file-viewer-name')?.textContent ?? 'nothing'

  await compose()
  await typeIn(field('To'), 'anna@test.local')
  await typeIn(field('Subject'), 'Slides for Thursday')
  await typeIn(top(), 'Hi Anna,\n\nhere are the slides and the agenda.', 28)
  const input = $('.composer input[type=file]')
  const files = new DataTransfer()
  files.items.add(await fileOf('demos/files/Q3 slides.pdf', 'Q3 slides.pdf', 'application/pdf'))
  files.items.add(await fileOf('demos/files/agenda.txt', 'agenda.txt', 'text/plain'))
  input.files = files.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await until('the attachments', () => document.querySelectorAll('.composer .file-card').length === 2 || undefined)
  await say('Two files attached. Which slides were they?')
  await click([...document.querySelectorAll('.composer .file-card')].find((c) => c.textContent.includes('Q3')))
  await until('the PDF or its error', () => viewer()?.querySelector('.pdf-page canvas, .error'))
  seen.push(`clicked the PDF: viewing ${viewing()}, ${viewer().querySelector('.error')?.textContent ?? `${viewer().querySelectorAll('.pdf-page canvas').length} page(s) drawn`}`)
  await say('Click a file to preview it', 2400)
  await press('→', () => keyHere('ArrowRight'))
  await sleep(1500)
  seen.push(`after →: viewing ${viewing()}: ${viewer()?.querySelector('.file-viewer-text, .error')?.textContent.slice(0, 19)}; focus on ${document.activeElement?.className}`)
  await say('← and → step through the attachments', 2400)
  await press('Esc', () => keyHere('Escape'))
  await sleep(600)
  seen.push(`after Esc: ${viewer() ? 'viewer open' : 'viewer closed'}, ${$('.composer') ? 'composer open' : 'composer closed'}, cards: ${[...document.querySelectorAll('.file-card')].map((c) => c.textContent)}`)
  if (!$('.composer')) return seen
  await rightClick([...document.querySelectorAll('.composer .file-card')].find((c) => c.textContent.includes('agenda')))
  await say('It is in the file’s menu too', 1600)
  await click(menuItem('Preview'))
  await until('the viewer', viewer)
  seen.push(`from the menu: viewing ${viewing()}`)
  await sleep(1500)
  await press('Esc', () => keyHere('Escape'))
  await sleep(800)
  return seen
}
