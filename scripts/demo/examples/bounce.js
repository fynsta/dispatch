// Mail that came back: the reader says to whom it couldn't go and why, in words, keeps what the server said behind a
// click, and Find message opens the message that bounced, here a lunch invitation to a misspelt address.
async ({ sleep, $, say, click, button, row }) => {
  const seen = []
  const card = () => $('.bounce')

  await say('A message came back', 1800)
  await click(row(/Delivery Status Notification/))
  await sleep(1400)
  seen.push(`card: ${card()?.getAttribute('aria-label') ?? 'none'} — ${card()?.querySelector('.note-line')?.textContent}`)
  seen.push(`the report's fields in the text: ${/Reporting-MTA/.test($('.reader')?.textContent ?? '') ? 'yes' : 'no'}`)
  seen.push(`files: ${[...document.querySelectorAll('.reader .file-card-name')].map((f) => f.textContent.trim()).join(', ') || 'none'}`)
  await say('Dispatch says to whom it couldn’t go, and why', 2600)
  await say('The message it was', 1600)
  await click($('.bounce-said summary'))
  seen.push(`server said open: ${$('.bounce-said')?.open}`)
  await say('What their server said, behind a click', 2400)
  await click(button(/Find message/))
  await sleep(2200)
  seen.push(`then open: ${$('.reader h1, .reader .subject')?.textContent?.trim() ?? 'nothing'}, to ${[...document.querySelectorAll('.reader .muted.small')].map((e) => e.textContent).find((x) => x.startsWith('to ')) ?? '?'}`)
  await say('Find message opens it: the address was misspelt', 2800)
  await say('')
  return seen
}
