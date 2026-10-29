// What a list shows when it is empty, a small drawing over a line: another folder only says so, a search that finds
// nothing says that, an inbox cleared by hand says all is done, and People says who is to come. Returns the words
// and the drawing on screen at each step.
async ({ sleep, $, say, press, keydown, typeIn }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  // Opens a folder, holding the caption over it while its list arrives; returns what the list says.
  const folder = async (name, caption = name, hold = 1600) => {
    ;[...document.querySelectorAll('.sidebar .item')].find((e) => new RegExp(`^${name}`).test(e.textContent.trim()))?.click()
    await say(caption, hold)
    return $('.empty') ? `“${$('.empty').textContent.trim()}” (${$('.empty-art')?.dataset.kind})` : `${document.querySelectorAll('.list-row').length} rows`
  }

  await say('Another folder that is empty just says so', 1200)
  for (const name of ['Drafts', 'Sent', 'Done', 'Spam', 'Trash']) seen.push(`${name}: ${await folder(name)}`)

  seen.push(`Inbox: ${await folder('Inbox', 'A search that finds nothing says so', 600)}`)
  await press('/', () => key('/'))
  await sleep(400)
  await typeIn($('input[aria-label=Search]'), 'zzzqqq', 40)
  $('input[aria-label=Search]').form.requestSubmit()
  await sleep(1500)
  seen.push(`search: “${$('.empty')?.textContent.trim()}”`)
  await say('', 1500)
  keydown($('input[aria-label=Search]'), 'Escape')
  await sleep(700)

  await say('Only an inbox you clear yourself says all is done', 1600)
  for (let i = 0; i < 2; i++) {
    await press('E', () => key('e'))
    await sleep(900)
  }
  seen.push(`inbox cleared: “${$('.empty')?.textContent.trim()}” (${$('.empty-art')?.dataset.kind})`)
  await say('', 2200)

  await say('And People, before you have written to anyone', 600)
  await press('G', () => key('g'))
  await press('P', () => key('p'))
  await sleep(1200)
  seen.push(`people: “${$('.empty')?.textContent.trim()}” (${$('.empty-art')?.dataset.kind})`)
  await say('', 2200)
  return seen
}
