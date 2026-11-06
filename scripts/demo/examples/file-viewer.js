// A message's PDF, text and pictures are shown in the window: a click or Space opens them, ← and → go between them.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const viewer = () => {
    const dialog = $('.file-viewer')
    if (!dialog) return 'no viewer'
    const shown = dialog.querySelector('.file-viewer-body iframe, .file-viewer-body img, .file-viewer-body pre')
    return `${dialog.getAttribute('aria-label')} as ${shown?.tagName.toLowerCase() ?? 'nothing'}`
  }
  const key = (name) => keydown($('.file-viewer') ?? document.body, name)

  await say('A message with a PDF, a table and a photo', 1800)
  await click(row(/Q3 numbers/))
  await sleep(1200)
  await say('Clicking a file shows it, without saving it')
  await click([...document.querySelectorAll('.file-card')].find((c) => /Q3 Report/.test(c.textContent)))
  await sleep(2600)
  seen.push(`clicked the PDF: ${viewer()}`)
  await say('→ goes to the next file')
  await press('→', () => key('ArrowRight'))
  await sleep(1800)
  seen.push(`after →: ${viewer()}`)
  await press('→', () => key('ArrowRight'))
  await sleep(1800)
  seen.push(`after → again: ${viewer()}`)
  await say('Esc closes it')
  await press('Esc', () => key('Escape'))
  await sleep(900)
  seen.push(`after Esc: ${viewer()}`)
  await say('From the keyboard: ⇧A goes to the files, Space shows one')
  await press('⇧A', () => keydown(document.body, 'A', { shiftKey: true }))
  await sleep(700)
  await press('→', () => keydown(document.activeElement, 'ArrowRight'))
  await sleep(500)
  await press('Space', () => keydown(document.activeElement, ' '))
  await sleep(2000)
  seen.push(`Space on the second file: ${viewer()}`)
  await press('Space', () => key(' '))
  await sleep(1000)
  seen.push(`after Space again: ${viewer()}`)
  return seen
}
