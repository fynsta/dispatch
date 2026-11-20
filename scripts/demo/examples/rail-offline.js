// The rail's mail badge while an account's server can't be reached: the unread count, and a cloud apart from it.
async ({ sleep, until, $, network, click, shot }) => {
  const mail = () => document.querySelector('.section-rail-item')
  const seen = []
  await until('the list', () => $('.list-row'), 60000)
  await until('the unread count', () => mail().querySelector('.section-rail-badge'), 60000)
  seen.push(`online: ${mail().getAttribute('aria-label')}`)
  await shot('rail-online')
  await network(false)
  await until('the offline sign', () => $('.offline-sign'), 60000)
  await click($('.offline-sign'))
  await until('the cloud on the rail', () => mail().querySelector('.section-rail-trouble'), 60000)
  await sleep(1500)
  seen.push(`offline: ${mail().getAttribute('aria-label')}`, `palette open: ${!!$('.palette-input')}`, `notice: ${$('.toast')?.innerText ?? ''}`)
  await shot('rail-offline')
  await network(true)
  return seen
}
