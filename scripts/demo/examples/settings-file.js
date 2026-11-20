// Settings → Advanced → Settings file: exporting the settings, a saved search removed, and the file imported again
// bringing it back, with what the import took said beneath.
async ({ sleep, until, $, say, press, keydown, click, act }) => {
  const seen = []
  const searches = () => [...document.querySelectorAll('.settings-body input.name')].map((i) => i.value)

  await say('Settings → Advanced → Settings file', 1600)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(700)
  await click($('#settings-advanced'))
  await sleep(900)
  const row = [...document.querySelectorAll('.settings-body .stacked.inline')].find((r) => r.textContent.includes('Settings file'))
  row.scrollIntoView({ block: 'center' })
  await sleep(600)
  seen.push(`row: ${row.textContent.trim()}`)

  await say('Export saves them as a file')
  const exported = $('.settings-file-actions a')
  await click(exported)
  await sleep(1200)
  // What Export saved, as the file picked on the other Mac.
  const text = await act(async () => (await fetch(exported.href)).text())()
  const file = JSON.parse(text)
  seen.push(`exported: ${Object.keys(file.settings).join(', ')}; accounts by address: ${file.accounts.map((a) => a.email).join(', ')}`)

  await say('A saved search removed')
  await click($('#settings-searches'))
  await sleep(900)
  seen.push(`searches before: ${searches().join(', ')}`)
  await click($('button[aria-label="Remove Invoices"]'))
  await sleep(900)
  seen.push(`searches after removing: ${searches().join(', ')}`)

  await say('Import takes the file back')
  await click($('#settings-advanced'))
  await sleep(900)
  const input = $('.settings-body input[type=file]')
  input.click = () => {
    const files = new DataTransfer()
    files.items.add(new File([text], 'Dispatch settings.json', { type: 'application/json' }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await click([...document.querySelectorAll('.settings-file-actions button')].find((b) => b.textContent.includes('Import')))
  await until('the import’s answer', () => $('.settings-body .imported, .settings-body .error'), 5000).catch(() => null)
  await sleep(400)
  const status = $('.settings-body .imported') ?? $('.settings-body .error')
  status?.scrollIntoView({ block: 'center' })
  seen.push(`import says: ${status?.textContent.trim()}`)
  await say('It says what it took', 2400)

  await say('The search is back')
  await click($('#settings-searches'))
  await sleep(1500)
  seen.push(`searches after importing: ${searches().join(', ')}`)

  await say('')
  return seen
}
