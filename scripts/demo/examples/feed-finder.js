// Finding a site's feeds: its address pasted into Subscribe follows its only feed at once, or lists every feed it
// offers, those followed already marked, for ↵ to follow the one picked. The seed's feeds are served on this Mac by
// feeds.mjs; the first's site names all three, the second's only its own.
async ({ sleep, $, say, press, keyHere, servers }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const items = () => [...document.querySelectorAll('.palette-item')].map((i) => i.textContent.trim())
  const feedNames = () => [...document.querySelectorAll('nav[aria-label=Feeds] .sidebar-list .item .name')].map((n) => n.textContent)
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''

  await press('G F', () => (keyHere('g'), keyHere('f')))
  for (let i = 0; i < 40 && !feedNames().includes('Startup Digest Nord: Podcast'); i++) await sleep(250)
  seen.push(`feeds: ${feedNames().join(', ')}`)
  await say('One feed of the site is followed already', 1600)

  await say('C subscribes, where Mail composes')
  await press('C', () => keyHere('c'))
  await sleep(500)
  await say('A site with one feed is followed as soon as it is pasted')
  await press('⌘V', () => (input().focus(), document.execCommand('insertText', false, `${servers.feeds}/1/`)))
  for (let i = 0; i < 40 && !toast(); i++) await sleep(250)
  seen.push(`one feed: ${toast()}`)
  await sleep(1500)

  await press('C', () => keyHere('c'))
  await sleep(500)
  await say('One with several lists them')
  await press('⌘V', () => (input().focus(), document.execCommand('insertText', false, `${servers.feeds}/0/`)))
  for (let i = 0; i < 40 && !$('.palette-item[role=option]'); i++) await sleep(250)
  seen.push(`offered: ${items().join(' | ')}`)
  await say('Every feed it offers shows, to pick from', 2000)

  await press('↓', () => keyHere('ArrowDown'))
  await press('↑', () => keyHere('ArrowUp'))
  await sleep(400)
  seen.push(`picked: ${$('.palette-item[data-selected]')?.textContent}`)
  await press('↵', () => input().form.requestSubmit())
  for (let i = 0; i < 40 && !toast().endsWith('Nord'); i++) await sleep(250)
  seen.push(`toast: ${toast()}`)
  await sleep(1200)
  seen.push(`feeds after: ${feedNames().join(', ')}`)
  await say('…and it is followed', 1800)
  return seen
}
