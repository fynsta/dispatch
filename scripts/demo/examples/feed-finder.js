// Finding a site's feeds: its address pasted into Subscribe follows its only feed at once, or lists every feed it
// offers, those followed already marked, for ↵ to follow the one picked. The seed's feeds are served on this Mac by
// feeds.mjs; the first's site names all three, the second's only its own.
async ({ sleep, until, $, say, press, keyHere, servers }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const items = () => [...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim())
  const feedNames = () => [...document.querySelectorAll('nav[aria-label=Feeds] .sidebar-list .item .name')].map((n) => n.textContent)
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''

  await press('G F', () => (keyHere('g'), keyHere('f')))
  await until('the feed', () => feedNames().includes('Startup Digest Nord: Podcast'), 10000).catch(() => null)
  seen.push(`feeds: ${feedNames().join(', ')}`)
  await say('One feed of the site is followed already', 1600)

  await say('C subscribes, where Mail composes')
  await press('C', () => keyHere('c'))
  await sleep(500)
  await say('A site with one feed is followed as soon as it is pasted')
  await press('⌘V', () => (input().focus(), document.execCommand('insertText', false, `${servers.feeds}/1/`)))
  await until('the notice', () => toast(), 10000).catch(() => null)
  seen.push(`one feed: ${toast()}`)
  await sleep(1500)

  await press('C', () => keyHere('c'))
  await sleep(500)
  await say('One with several lists them')
  await press('⌘V', () => (input().focus(), document.execCommand('insertText', false, `${servers.feeds}/0/`)))
  await until('the suggestions', () => $('.palette-item[role=option]'), 10000).catch(() => null)
  seen.push(`offered: ${items().join(' | ')}`)
  await say('Every feed it offers shows, to pick from', 2000)

  await press('↓', () => keyHere('ArrowDown'))
  await press('↑', () => keyHere('ArrowUp'))
  await sleep(400)
  seen.push(`picked: ${$('.palette-item[data-selected]')?.textContent}`)
  await press('↵', () => input().form.requestSubmit())
  await until('the notice', () => toast().endsWith('Nord'), 10000).catch(() => null)
  seen.push(`toast: ${toast()}`)
  await sleep(1200)
  seen.push(`feeds after: ${feedNames().join(', ')}`)
  await say('…and it is followed', 1800)
  return seen
}
