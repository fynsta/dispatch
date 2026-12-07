async ({ sleep, until, $, say, press, keydown, click, row }) => {
  const seen = []
  const viewer = () => {
    const dialog = $('.file-viewer')
    if (!dialog) return 'no viewer'
    const pages = [...dialog.querySelectorAll('.pdf-page')]
    if (pages.length) return `${dialog.getAttribute('aria-label')} as ${pages.length} page(s), drawn ${pages.filter((p) => p.querySelector('canvas')?.width > 300).length}`
    const shown = dialog.querySelector('.file-viewer-body img, .file-viewer-body pre')
    return `${dialog.getAttribute('aria-label')} as ${shown?.tagName.toLowerCase() ?? 'nothing'}`
  }
  const key = (name) => keydown($('.file-viewer') ?? document.body, name)

  await say('A message with a PDF, a table and a photo', 1800)
  await say('Clicking its file in the list shows it')
  await click((await until('the message', () => row(/Q3 numbers/))).querySelector('.row-file'))
  await sleep(2600)
  seen.push(`clicked the row’s file: ${viewer()}, row open: ${!!$('.reader')}`)
  await press('Esc', () => key('Escape'))
  await sleep(700)
  await say('+2 shows the next one')
  await click(row(/Q3 numbers/).querySelector('.row-files-more'))
  await sleep(2000)
  seen.push(`clicked +2: ${viewer()}`)
  await press('Esc', () => key('Escape'))
  await sleep(700)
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
