// In All inboxes each conversation's account is a dot in its color before its name, not a pill like a label; over an
// account's Trash, Clear Trash asks in a dialog, then deletes what is there for good.
async ({ sleep, until, $, say, click, button }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row')]
  const sidebarItem = (name) => [...document.querySelectorAll('nav.sidebar .item')].filter((i) => i.querySelector('.name')?.textContent === name)

  await until('the inbox and Trash', () => rows().length >= 2 && sidebarItem('Trash').length).catch(() => null)
  seen.push(`sidebar: ${[...document.querySelectorAll('nav.sidebar .name')].map((n) => n.textContent).join(', ')}`)
  await sleep(1200)
  const tag = $('.list-row .tag.account')
  seen.push(`All inboxes: ${rows().length} rows, account tag "${tag?.textContent}" ${tag ? `background ${getComputedStyle(tag).backgroundColor}` : ''}`)
  await say('In All inboxes, the account shows as a dot in its color, apart from labels', 2600)
  await click(sidebarItem('Trash')[0])
  await until('the banner', () => $('.list-banner'), 10000).catch(() => null)
  await sleep(800)
  seen.push(`Trash: ${rows().length} rows, banner "${$('.list-banner')?.textContent}"`)
  await say('Over Trash: Clear Trash')
  await click(button(/^Clear Trash$/))
  await until('the question', () => /messages are/.test($('.confirm')?.textContent ?? ''), 10000).catch(() => null)
  await sleep(600)
  seen.push(`asks: ${$('.confirm h2')?.textContent} / ${$('.confirm p')?.textContent} / ${[...document.querySelectorAll('.confirm button')].map((b) => b.textContent).join(' | ')}`)
  await say('It asks first, saying how many go', 2400)
  await click(button(/^Delete for good/))
  await until('the notice', () => /in Trash for good|already empty/.test($('.toast')?.textContent ?? ''), 10000).catch(() => null)
  await sleep(1200)
  seen.push(`after: ${rows().length} rows, toast "${$('.toast')?.textContent.trim()}"`)
  await say('Trash is empty, for good', 2000)
  return seen
}
