// A feed followed at another address, such as another view of the same site: its menu's Change address… starts from the
// address it has, and the feed keeps its name, folder and what was read. The seed's feeds are served on this Mac by
// feeds.mjs: the first followed, the second (its "curated" view) only served.
async ({ sleep, until, $, say, press, keyHere, typeIn, click, rightClick }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const subjects = () => [...document.querySelectorAll('.list-row')].map((r) => `${r.querySelector('.subject')?.textContent.trim()}${r.classList.contains('unread') ? ' (unread)' : ''}`)
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('LessWrong'), 10000).catch(() => null)
  await click(feedRow('LessWrong'))
  await sleep(1200)
  seen.push(`before: ${subjects().join(' | ')}`)
  await say('LessWrong’s frontpage is too much; its curated feed is a few posts a week', 2200)

  await say('A feed’s menu changes its address')
  await rightClick(feedRow('LessWrong'))
  await sleep(500)
  seen.push(`menu: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent).join(', ')}`)
  await click([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent === 'Change address…'))
  await sleep(700)
  seen.push(`starts from: ${input().value}`)
  await say('It starts from the one it has', 1400)
  const at = input().value.lastIndexOf('/0/') + 1
  input().setSelectionRange(at, at + 1)
  await sleep(400)
  await typeIn(input(), '1', 120)
  await sleep(700)
  seen.push(`palette: ${input().value} → ${$('.palette-item')?.textContent.trim()}`)
  await press('↵', () => click($('.palette-item')))
  await until('the notice', () => /Changed/.test(toast()), 6000).catch(() => null)
  seen.push(`toast: ${toast()}`)
  await sleep(1500)
  seen.push(`after: ${subjects().join(' | ')}`)
  seen.push(`still in Reading: ${Boolean(feedRow('LessWrong')?.closest('.nav-folder'))}`)
  await say('Same name, same folder; what you read stays read', 2400)
  return seen
}
