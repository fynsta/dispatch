// On a Mac, the Dock's count and notifications need macOS to allow Dispatch's notifications, with badges: Settings says
// so by the Dock setting in General and in Notifications, with a button to Dispatch's page of System Settings.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, click, pointAt }) => {
  const seen = []
  const tab = (id) => $(`#settings-${id}`)
  const note = () => [...document.querySelectorAll('.settings-body .setting-status')].map((p) => p.textContent).find((text) => /macOS/.test(text)) ?? 'no note'
  const opener = () => [...document.querySelectorAll('.settings-body button')].find((b) => b.textContent === 'Open System Settings')
  // What the buttons ask of the backend, which in a demo only logs that it would open System Settings.
  const asked = []
  const fetched = window.fetch
  window.fetch = (url, init) => (String(url).includes('notifications/system-settings') && asked.push(init?.method), fetched(url, init))

  await say('Settings → General', 1400)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(600)
  opener()?.scrollIntoView({ block: 'center' })
  await sleep(500)
  seen.push(`general: ${note()}`)
  await pointAt(opener())
  await say('The Dock shows a count only while macOS allows Dispatch’s notifications', 2600)
  await click(opener())
  seen.push(`asked: ${asked.length}`)
  await sleep(800)
  await pointAt(null)

  await say('Notifications says so too')
  await click(tab('notifications'))
  await sleep(800)
  seen.push(`notifications: ${note()}`)
  await pointAt(opener())
  await say('Open System Settings goes to Dispatch’s page there', 2400)
  await click(opener())
  await sleep(800)
  seen.push(`asked: ${asked.length}, ${asked.join(' ')}`)
  await pointAt(null)
  await sleep(600)
  return seen
}
