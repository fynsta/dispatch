// Save all: a message with several files saves them all at once into one folder, from the button after them, ⌘K or
// ⇧⌘S. In a demo the folder is Downloads in the work folder's saved/ and nothing asks; run.sh lists what was saved there, where a
// name saved twice is numbered rather than written over.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row }) => {
  const seen = []
  const toast = () => $('.toast')?.textContent.trim() ?? 'none'
  const files = () => [...document.querySelectorAll('.reader .file-card')].map((f) => f.textContent.replace(/\s+/g, ' ').trim())
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  async function saved() {
    await until('the files to be saved', () => /^Saved/.test(toast()))
    seen.push(`toast: ${toast()}`)
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 3)
  await sleep(1000)

  await say('Save all attachments at once', 1800)
  await click(row(/Ahornstraße/))
  await until('the attachments', () => files().length === 4 && $('.save-all'))
  seen.push(`files: ${files().join(' | ')}`)
  await say('Four files, and Save all after them')
  await click($('.save-all'))
  await saved()
  await say('Dispatch asks for a folder, Downloads to begin with, and saves them all there', 2600)

  await say('⌘K → Save all attachments does the same')
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until('the palette', () => $('.palette input'))
  await typeIn($('.palette input'), 'save all', 70)
  await sleep(500)
  seen.push(`palette: ${$('.palette-item[data-selected]')?.textContent.trim()}`)
  await until('the last toast to go', () => toast() === 'none')
  await press('↵', () => keyHere('Enter'))
  await saved()
  await say('The same files again: numbered, never written over', 2400)

  await say('⇧⌘S, reading any message with files')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  await click(row(/Q3 numbers/))
  await until('the attachments', () => files().length === 2)
  seen.push(`files: ${files().join(' | ')}`)
  await sleep(600)
  await until('the last toast to go', () => toast() === 'none')
  await press('⇧⌘S', () => keydown(document.body, 's', { metaKey: true, shiftKey: true }))
  await saved()
  await sleep(1800)
  await say('')
  return seen
}
