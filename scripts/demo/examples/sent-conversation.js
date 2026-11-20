// Opening a conversation from Sent: which messages are open on each frame, and how long each request takes.
// Gmail's, run with PROVIDERS=1 SPEED=1: All Mail brings the other side of the conversation in.
async ({ sleep, until, $, say, press, keydown, click, row }) => {
  const seen = []
  const requests = []
  const fetched = window.fetch
  window.fetch = async (url, init) => {
    const from = performance.now()
    const answer = await fetched(url, init)
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0]
    if (/\/api\/(message|conversation)$/.test(path)) requests.push(`${path} ${Math.round(performance.now() - from)} ms, from ${Math.round(from - opened)} ms`)
    return answer
  }
  const states = []
  const openNow = () => [...document.querySelectorAll('.reader-message')].map((m) => `${m.querySelector('.meta strong, strong')?.textContent?.trim() ?? '?'}${m.classList.contains('folded') ? '' : '*'}`).join(' ')
  let opened = 0
  let watching = false
  const watch = () => {
    if (!watching) return
    const now = openNow()
    if (states.at(-1)?.state !== now) states.push({ at: Math.round(performance.now() - opened), state: now })
    requestAnimationFrame(watch)
  }

  await say('Opening a conversation from Sent', 1500)
  await press('G T', () => (keydown(document.body, 'g'), keydown(document.body, 't')))
  await until('the Team offsite row', () => row(/Team offsite/), 10000).catch(() => null)
  await sleep(1500)
  watching = true
  opened = performance.now()
  requestAnimationFrame(watch)
  await click(row(/Team offsite/))
  await sleep(3000)
  watching = false
  seen.push(...states.map((s) => `${s.at} ms: ${s.state || '(nothing)'}`))
  seen.push(...requests)
  await say('Opening it again', 1200)
  keydown(document.body, 'Escape')
  await sleep(800)
  states.length = 0
  requests.length = 0
  watching = true
  opened = performance.now()
  requestAnimationFrame(watch)
  await click(row(/Team offsite/))
  await sleep(3000)
  watching = false
  seen.push('again:', ...states.map((s) => `${s.at} ms: ${s.state || '(nothing)'}`), ...requests)
  return seen
}
