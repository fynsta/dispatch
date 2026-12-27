async ({ sleep, until, $, say, press, keydown, typeIn, click, row }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.rows [role=option]')]
  const search = async (words) => {
    await press('/', () => keydown(document.body, '/'))
    const field = await until('the search field', () => $('.window-bar .search-field input'))
    field.select()
    await typeIn(field, words)
    field.form?.requestSubmit()
  }
  const found = (label) => {
    for (const r of rows()) {
      const marks = [...r.querySelectorAll('.marked-sought')].map((m) => m.textContent)
      seen.push(`${label}: ${r.querySelector('.sender')?.textContent} | file: ${r.querySelector('.row-file')?.textContent ?? 'none'} | ${r.querySelector('.snippet')?.textContent} | marked: ${marks.join(', ')}`)
    }
  }

  await until('the inbox', () => row(/Your documents/))
  await say('When does the flat’s notice period end? It’s in a PDF, somewhere', 2600)
  await search('notice period')
  await until('the mail with the contract', () => rows().length === 1 && $('.row-file'))
  await say('Search finds the mail by the words inside its attachment', 3200)
  found('notice period')
  await say('The result names the file; clicking it opens the file')
  await click($('.row-file'))
  await until('the viewer', () => $('.file-viewer .pdf-page canvas'))
  await sleep(2600)
  seen.push(`viewer: ${$('.file-viewer').getAttribute('aria-label')}`)
  await press('Esc', () => keydown($('.file-viewer'), 'Escape'))
  await sleep(700)
  await search('bicycle cellar')
  await until('all three', () => rows().length === 3)
  await say('Words in a message, a Word file and a PDF', 3200)
  found('bicycle cellar')
  await say('', 600)
  return seen
}
