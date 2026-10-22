// Settings → General picks the Dock's badge and when mail is marked read, Notifications is a section of its own, and
// Feeds sit with Calendar and People. Opened mail then stays unread until it has been open three seconds.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const section = () => $('[role=tab][aria-selected=true]')?.textContent.trim() ?? 'closed'
  const tab = (id) => $(`#settings-${id}`)
  const radio = (text) => [...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === text)
  const toggle = (name) => [...document.querySelectorAll('[role=switch]')].find((s) => s.closest('label')?.textContent.trim() === name)
  const picked = () => [...document.querySelectorAll('[role=radio][aria-checked=true]')].map((r) => r.textContent).join(', ')
  const unread = () => (row(/Q3 numbers/)?.classList.contains('unread') ? 'unread' : 'read')

  await say('Settings → General', 1400)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  seen.push(`opened: ${section()}, sections: ${[...document.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim()).join(' | ')}`)
  await say('What the Dock icon shows of unread mail', 1000)
  await click(radio('A dot'))
  await sleep(700)
  await say('When opened mail is marked read', 1000)
  await click(radio('After 3 seconds'))
  seen.push(`general: ${picked()}`)
  await sleep(1400)

  await say('Notifications, a section of its own')
  await click(tab('notifications'))
  seen.push(`then: ${section()}`)
  await sleep(1000)
  await click(radio('People you’ve written to'))
  await sleep(700)
  await click(toggle('Play a sound'))
  seen.push(`notifications: ${picked()}, sound ${toggle('Play a sound').checked ? 'on' : 'off'}`)
  await sleep(1600)

  await say('Views: Calendar, People and Feeds, together')
  await click(tab('views'))
  seen.push(`then: ${section()}, heading “${$('.settings-body h2')?.textContent}”`)
  await sleep(1000)
  await click(toggle('Feeds'))
  await sleep(1400)
  seen.push(`feeds: ${toggle('Feeds').checked ? 'on' : 'off'}, list shown: ${Boolean($('.settings-body .feeds button'))}`)
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(800)

  await say('Opened and left at once, it stays unread')
  seen.push(`before: Q3 numbers ${unread()}`)
  await click(row(/Q3 numbers/))
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1000)
  seen.push(`left after a second: ${unread()}`)
  await sleep(1000)
  await say('Open three seconds, it is read')
  await click(row(/Q3 numbers/))
  await sleep(4000)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1000)
  seen.push(`left after four seconds: ${unread()}`)
  await sleep(1200)
  await say('')
  return seen
}
