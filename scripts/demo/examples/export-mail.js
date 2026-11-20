// Export mail and backup: ⌘K → Export mail and backup opens its page of Settings → Advanced, where mail goes into a new folder of
// .eml files, or one .mbox file per folder, with the contacts as vCards and the calendars as .ics files. In a demo the
// folder is the work folder's saved/Downloads, which run.sh lists at the end.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, setValue, shot }) => {
  const seen = []
  const key = (label, k, mods = {}) => press(label, () => keydown(document.body, k, mods))
  const exportButton = () => [...document.querySelectorAll('.advanced button')].find((b) => b.textContent.trim() === 'Export…')
  const status = () => {
    const said = $('.export-mail-status')?.innerText.replace(/\s+/g, ' ').trim()
    return said?.startsWith('Exported') ? said : undefined
  }
  await until('the inbox', () => document.querySelectorAll('.list-row').length >= 2, 30000)
  await sleep(1500)

  await say('⌘K → Export mail and backup', 1200)
  await key('⌘K', 'k', { metaKey: true })
  await until('the palette', () => $('.palette input'), 30000)
  await typeIn($('.palette input'), 'export mail', 60)
  await sleep(500)
  await press('↵', () => keyHere('Enter'))
  await until('Export mail', exportButton, 30000)
  await sleep(1000)
  seen.push(`page: ${$('.advanced h2')?.textContent}`)

  await say('Every folder as .eml files, with contacts and calendars')
  await click(exportButton())
  await until('the first export', status, 30000)
  seen.push(`first: ${status()}`)
  await shot('export-mail')
  await sleep(1500)

  await say('Or one .mbox file for each folder')
  const as = [...document.querySelectorAll('.advanced select')].find((s) => s.options[1]?.textContent.includes('.mbox'))
  as.value = '1'
  as.dispatchEvent(new Event('change', { bubbles: true }))
  await sleep(600)
  const first = status()
  await click(exportButton())
  await until('the second export', () => status() && status() !== first, 30000)
  seen.push(`second: ${status()}`)
  await sleep(1500)
  await say('Back in Advanced, it is one row')
  await click([...document.querySelectorAll('.advanced button')].find((b) => b.textContent.trim() === 'Back'))
  await until('Advanced', () => $('.advanced h2')?.textContent === 'Advanced', 30000)
  const row = [...document.querySelectorAll('.advanced .stacked')].find((r) => r.textContent.startsWith('Export mail'))
  row.scrollIntoView({ block: 'center' })
  await sleep(800)
  seen.push(`Advanced's row: ${row.innerText.replace(/\s+/g, ' ')}; choices there: ${document.querySelectorAll('.advanced input[type=checkbox]').length}`)
  await shot('export-row')
  await sleep(1500)
  return seen
}
