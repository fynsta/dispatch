// Settings → Notifications picking the sound of mail's notifications and of reminders' among Dispatch's own, each played
// as it is picked. The film has no sound, and notifications themselves are the system's, which a film made offscreen
// can't show; main.test.js has what they say, and their icons.
async ({ sleep, $, say, press, keydown, click, pointAt }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const select = (label) => [...document.querySelectorAll('.stacked')].find((s) => s.querySelector('span')?.textContent === label)?.querySelector('select')
  const shown = (label) => select(label)?.selectedOptions[0]?.textContent ?? 'none'
  // Playing is what the window does as a sound is picked: the film has no sound, so it is counted instead.
  const played = []
  HTMLMediaElement.prototype.play = function () {
    played.push(this.src.split('/').pop())
    return Promise.resolve()
  }
  const pick = async (label, name) => {
    const it = select(label)
    await pointAt(it)
    await sleep(500)
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(it, [...it.options].find((o) => o.textContent === name).value)
    it.dispatchEvent(new Event('change', { bubbles: true }))
    await sleep(900)
  }

  await say('Settings → Notifications')
  await press('⌘,', () => key(',', { metaKey: true }))
  await waitFor(() => $('#settings-notifications'))
  await click($('#settings-notifications'))
  await waitFor(() => select('Sound'))
  await sleep(800)
  seen.push(`sound: ${shown('Sound')}, reminders: ${shown('Reminder sound')}`)
  seen.push(`sounds offered: ${[...select('Sound').options].map((o) => o.textContent).join(', ')}`)

  await say('Mail can sound like Dispatch, not like every other app', 2400)
  await pick('Sound', 'Pop')
  await pick('Sound', 'Chime')
  await say('Each plays as it is picked', 2000)
  await say('Reminders of events and tasks get one of their own')
  await pick('Reminder sound', 'Bell')
  await pick('Reminder sound', 'Rise')
  seen.push(`then sound: ${shown('Sound')}, reminders: ${shown('Reminder sound')}`)
  seen.push(`played: ${played.join(', ')}`)

  seen.push(`sections: ${[...document.querySelectorAll('.notifications > h3')].map((h) => h.textContent).join(', ')}`)
  await say('None keeps mail quiet, and reminders as they were', 2400)
  await pick('Sound', 'None')
  seen.push(`muted: sound ${shown('Sound')}, reminders ${shown('Reminder sound')}`)
  await sleep(800)
  await pick('Sound', 'Chime')
  await pointAt(null)
  seen.push(`back: sound ${shown('Sound')}, reminders ${shown('Reminder sound')}`)
  await sleep(1500)
  return seen
}
