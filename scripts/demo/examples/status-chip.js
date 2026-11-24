// The window bar's status: the event about to start with its meeting's Join, and Offline in its place while the mail
// server can't be reached.
async ({ sleep, until, $, say, shot, network, click }) => {
  const seen = []
  const status = () => $('.window-bar-status')?.textContent.trim() ?? 'nothing'

  await until('the event in the bar', () => /Design review/.test(status()) && $('.window-bar-status-join'))
  seen.push(`soon: ${status()}`)
  await say('The next event shows in the bar, with Join', 1800)
  await shot('status-event')

  await network(false)
  await until('Offline in the bar', () => /Offline/.test(status()), 60_000)
  seen.push(`offline: ${status()}`)
  await say('Offline comes first', 1800)
  await shot('status-offline')
  await network(true)

  await click(await until('the event back in the bar', () => $('.window-bar-status-event'), 60_000))
  await sleep(1200)
  seen.push(`clicked: ${$('.calendar') ? 'calendar shown' : 'no calendar'}`)
  await say('')
  return seen
}
