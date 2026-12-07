async ({ sleep, until, $, say, press, keydown, typeIn, click }) => {
  const seen = []
  const rows = () => document.querySelectorAll('.list-row').length
  const picked = () => $('.picked')?.textContent ?? 'none'
  const gathered = async () => {
    await until('the selection', () => /^\d+ selected/.test(picked()), 30000)
  }
  const unread = () => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === 'Inbox')?.querySelector('.count')?.textContent ?? '0'
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const confirm = async () => {
    const asked = await until('the question', () => $('.confirm h2')?.textContent, 10000)
    await sleep(900)
    await click($('.confirm button.primary'))
    return asked
  }

  await until('the rows', () => rows() >= 10, 15000).catch(() => null)
  await sleep(800)
  seen.push(`inbox: ${rows()} rows loaded, ${unread()} unread`)
  await say('⌘A picks every one of the inbox, loaded or not')
  await press('⌘A', () => keydown(document.body, 'a', { metaKey: true }))
  await gathered()
  await sleep(1200)
  seen.push(`after ⌘A: ${picked()}; rows loaded ${rows()}`)
  await say('⇧U marks all of them read')
  await press('⇧U', () => keydown(document.body, 'U', { shiftKey: true }))
  seen.push(`asked: ${await confirm()}`)
  await sleep(2500)
  seen.push(`after ⇧U: ${toast()}; inbox unread ${unread()}`)

  await say('In a search, the bar picks all it finds')
  await press('/', () => keydown(document.body, '/'))
  await sleep(500)
  await typeIn($('form.search-field input'), 'from:digest', 60)
  await press('↵', () => $('form.search-field input').form.requestSubmit())
  await until('the results', () => document.querySelector('.list-row'), 10000).catch(() => null)
  $('form.search-field input').blur()
  await sleep(1500)
  await click($('.pick-all'))
  await gathered()
  await sleep(1000)
  seen.push(`search picked: ${picked()}; rows ${rows()}`)
  await say('E marks them all done')
  await press('E', () => keydown(document.body, 'e'))
  seen.push(`asked: ${await confirm()}`)
  await sleep(2500)
  seen.push(`after E: ${toast()}; rows ${rows()}`)
  await say('', 600)
  return seen
}
