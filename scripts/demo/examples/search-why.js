async ({ sleep, until, $, keydown, setValue, shot }) => {
  const seen = []
  await until('the inbox', () => $('.list-row'))
  await keydown(document.body, '/')
  const field = await until('the search field', () => $('.window-bar .search-field input'))
  setValue(field, 'brandt')
  field.form?.requestSubmit()
  await until('the results', () => document.querySelectorAll('.rows [role=option]').length >= 4, 30_000)
  await sleep(1500)
  for (const row of document.querySelectorAll('.rows [role=option]')) {
    const marks = [...row.querySelectorAll('.marked-sought')].map((m) => m.textContent)
    seen.push(`${row.querySelector('.sender')?.textContent} | ${row.querySelector('.snippet')?.textContent?.slice(0, 70)} | marked: ${marks.join(', ')}`)
  }
  await shot('search-why')
  return seen
}
