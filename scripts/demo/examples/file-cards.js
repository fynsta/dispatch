// A message's files as cards above its text: Jonas sends a board pack, a budget, a locked contract and photos; one line
// shows what fits with +N more, ⇧A goes to the first file and the arrows move between them; Anna's message of only
// photos shows them as thumbnails.
async ({ sleep, until, $, say, press, keydown, click, row, shot }) => {
  const seen = []
  const cards = () => [...document.querySelectorAll('.reader .file-card')].map((c) => c.querySelector('.file-kind')?.textContent + ' ' + c.querySelector('.file-card-name').textContent)
  const focused = () => document.activeElement?.closest('.file-card, .message-photo, .message-files-more')?.textContent.trim() ?? 'nothing'
  const arrow = (key) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))

  await until('the inbox', () => row(/board pack/), 10000).catch(() => null)
  await sleep(800)
  await say('Files sit at the top of the message, one line of them')
  await click(row(/board pack/))
  await until('the file cards', () => $('.reader .file-card'), 10000).catch(() => null)
  await sleep(1200)
  seen.push(`cards: ${cards().join(' | ')}`)
  seen.push(`save all: ${$('.message-files-save')?.title ?? 'none'}`)
  seen.push(`more: ${$('.message-files-more')?.textContent ?? 'none'}`)
  await shot('reader')

  await say('⇧A goes to the files, the arrows move between them')
  await press('⇧A', () => keydown(document.body, 'A', { shiftKey: true }))
  await sleep(700)
  seen.push(`after ⇧A: ${focused()}`)
  await press('→', () => arrow('ArrowRight'))
  await sleep(600)
  await press('→', () => arrow('ArrowRight'))
  await sleep(600)
  seen.push(`after → →: ${focused()}`)
  await shot('focused')

  if ($('.message-files-more')) {
    await say('+N more shows the rest')
    await click($('.message-files-more'))
    await sleep(900)
    seen.push(`all: ${cards().length} cards`)
    await shot('all')
  }

  await say('A message of only photos shows them as pictures')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await until('the row', () => row(/Saturday/), 10000).catch(() => null)
  await click(row(/Saturday/))
  await until('the photo', () => $('.reader .message-photo img'), 10000).catch(() => null)
  await sleep(1500)
  seen.push(`photos: ${document.querySelectorAll('.reader .message-photo').length}`)
  await shot('photos')
  await sleep(800)
  return seen
}
