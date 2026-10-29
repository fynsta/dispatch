// The images HTML mail shows from its own parts are kept in the copy, so recent mail reads offline with them. Remote
// images stay blocked, offline as online.
async ({ sleep, $, say, press, keydown, click, row, network }) => {
  const seen = []
  const rows = () => `rows: ${[...document.querySelectorAll('.list-row')].map((r) => r.textContent.slice(0, 50)).join(' | ')}`
  try {
    return await run()
  } catch (e) {
    return [...seen, `failed: ${e.message}`, rows()]
  }
  async function run() {
  const frame = () => [...document.querySelectorAll('iframe.mail')].at(-1)
  const images = () => [...(frame()?.contentDocument?.images ?? [])].map((i) => `${i.src.startsWith('data:') ? 'data: image' : i.src}${i.complete && i.naturalWidth ? ` (${i.naturalWidth}px wide, shows)` : ' (not shown)'}`)
  const until = async (check, ms = 40000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }

  await until(() => $('.list-row'))
  await sleep(1200)
  await say('Online, a message shows the images it carries itself', 2000)
  seen.push(`rows: ${[...document.querySelectorAll('.list-row')].map((r) => r.textContent.slice(0, 50)).join(' | ')}`)
  if (!row(/Your table on Friday/)) return seen
  await click(row(/Your table on Friday/))
  await until(() => frame()?.contentDocument?.images?.length)
  await sleep(1200)
  seen.push(`online, café: ${images().join(' | ')}`)
  await say('Remote images stay blocked until you allow them', 2400)

  // The copy fetches the images of recent mail in its sync round, a little after the HTML.
  await sleep(9000)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)

  await say('Now the connection is gone', 1800)
  await network(false)
  await sleep(800)
  seen.push(`rows offline: ${[...document.querySelectorAll('.list-row')].map((r) => r.textContent.slice(0, 40)).join(' | ')}`)
  await say('This message was never opened here', 2200)
  if (!row(/Your trip to/)) return seen
  await click(row(/Your trip to/))
  await until(() => frame()?.contentDocument?.images?.length, 20000)
  await sleep(1500)
  seen.push(`offline, trip: ${images().join(' | ')}`)
  await say('It reads from the copy, with its own image', 2800)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(700)
  await click(row(/Your table on Friday/))
  await sleep(1800)
  seen.push(`offline, café: ${images().join(' | ')}`)
  await say('Mail kept on this Mac reads as it does online', 2600)
  await network(true)
  return seen
  }
}
