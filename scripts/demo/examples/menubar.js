// The menu bar's popover, which the Mac app shows in a small window under its icon, drawn over the app in an iframe, as
// no window may show: the newest unread mail, and what E, R, ↵ and the arrows do to it.
async ({ sleep, $, say, press, shot }) => {
  const seen = []
  const frame = Object.assign(document.createElement('iframe'), { src: '/?menubar=1' })
  Object.assign(frame.style, { position: 'fixed', top: '16px', right: '16px', width: '380px', height: '440px', border: '1px solid #8886', borderRadius: '10px', zIndex: 9999, boxShadow: '0 12px 40px #0004' })
  document.body.append(frame)
  const inside = (selector) => frame.contentDocument?.querySelector(selector)
  const rows = () => [...(frame.contentDocument?.querySelectorAll('.menubar-row') ?? [])].map((r) => r.textContent.replace(/\s+/g, ' ').trim())
  const key = (k) => frame.contentWindow.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
  const until = async (done) => {
    for (let i = 0; !done() && i < 100; i++) await sleep(100)
  }

  await say('The menu bar icon opens the newest unread mail')
  await until(() => inside('.menubar-row'))
  await sleep(600)
  seen.push(`head: ${inside('.menubar-head')?.textContent}`, `rows: ${rows().length}`, ...rows())
  await shot('menubar')
  await press('J', () => key('j'))
  seen.push(`current after J: ${inside('.menubar-row.current')?.textContent.slice(0, 20)}`)
  await sleep(500)
  await say('E marks the one it is on done')
  const before = rows().length
  await press('E', () => key('e'))
  await until(() => rows().length < before)
  seen.push(`rows after E: ${rows().length}, head: ${inside('.menubar-head')?.textContent}`)
  await sleep(600)
  await say('R writes a reply, ↵ sends it from the window')
  await press('R', () => key('r'))
  await sleep(500)
  const reply = inside('.menubar-reply')
  seen.push(`reply field: ${reply ? reply.placeholder : 'none'}`)
  await shot('menubar-reply')
  await sleep(500)
  await press('Esc', () => key('Escape'))
  seen.push(`reply field after Esc: ${inside('.menubar-reply') ? 'open' : 'closed'}`)
  return seen
}
