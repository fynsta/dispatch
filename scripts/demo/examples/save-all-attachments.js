async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, pointAt, row }) => {
  const seen = []
  const toast = () => $('.toast')?.textContent.trim() ?? 'none'
  const files = () => [...document.querySelectorAll('.message-files .file-card, .message-files-more')].map((f) => f.textContent.replace(/\s+/g, ' ').trim())
  async function saved() {
    await until('the files to be saved', () => /^Saved/.test(toast()), 15000)
    seen.push(`toast: ${toast()}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3, 15000)
  await sleep(1000)

  await say('Save all attachments at once', 1800)
  await click(row(/Ahornstraße/))
  await until('the attachments', () => files().length >= 3 && $('.message-files-save'), 15000)
  seen.push(`files: ${files().join(' | ')}`)
  await say('Four files, and Save all at the end of their row')
  await click($('.message-files-save'))
  await pointAt(null)
  await saved()
  await say('Dispatch asks for a folder, Downloads to begin with, and saves them all there', 2600)

  await say('⌘K → Save all attachments does the same')
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until('the palette', () => $('.palette input'), 15000)
  await typeIn($('.palette input'), 'save all', 70)
  await sleep(500)
  seen.push(`palette: ${$('.palette-item[data-selected]')?.textContent.trim()}`)
  await until('the last toast to go', () => toast() === 'none', 15000)
  await press('↵', () => keyHere('Enter'))
  await saved()
  await say('The same files again: numbered, never written over', 2400)

  await say('⇧⌘S, reading any message with files')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  await click(row(/Q3 numbers/))
  await until('the attachments', () => files().length === 2, 15000)
  seen.push(`files: ${files().join(' | ')}`)
  await sleep(600)
  await until('the last toast to go', () => toast() === 'none', 15000)
  await press('⇧⌘S', () => keydown(document.body, 's', { metaKey: true, shiftKey: true }))
  await saved()
  await sleep(1800)
  await say('')
  return seen
}
