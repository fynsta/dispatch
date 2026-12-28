async ({ sleep, until, $, say, press, keydown, click, typeIn, button }) => {
  const seen = []
  const note = () => $('.snippet-note')?.textContent ?? 'none'
  async function kept() {
    const response = await fetch('/api/settings', { headers: { 'x-dispatch-token': sessionStorage.getItem('token') ?? '' } })
    return (await response.json()).snippets.map((s) => `;${s.name}`).join(' ')
  }

  await say('Settings keep what you type, without closing them', 1800)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await click(await until('the Writing section', () => $('#settings-writing')))
  await click(await until('Add snippet', () => button(/Add snippet/)))
  await typeIn(await until('the snippet', () => $('.snippet-edit textarea')), 'Thanks, I’ll get back to you tomorrow.', 30)
  await until('the note', () => $('.snippet-note'))
  seen.push(`a snippet without a name: ${note()}, kept: ${(await kept()) || 'none'}`)
  await say('A snippet without a name says what it lacks', 2200)

  await typeIn($('.snippet-name input'), 'tomorrow', 60)
  seen.push(`named: note ${note()}`)
  await until('the snippet to be kept', kept)
  seen.push(`kept with Settings still open: ${await kept()}`)
  await say('Named, it is kept a second after the last key', 2400)
  await sleep(600)
  return seen
}
