// The window's sections: Mail, Calendar, Tasks, People and Feeds each in the rail, with its badge, its own sidebar and
// its title in the one head; G and a key go to each, the sidebar hides with the rail staying.
async ({ sleep, $, say, press, keydown, click, pointAt, shot }) => {
  const seen = []
  const rail = (name) => [...document.querySelectorAll('.section-rail-item')].find((b) => b.querySelector('.section-rail-label')?.textContent === name)
  const where = (name) =>
    seen.push(`${name}: head “${$('header h1')?.textContent}”, sidebar “${$('nav.sidebar')?.getAttribute('aria-label')}”, current ${$('.section-rail [aria-current]')?.textContent}`)
  const row = (text) => [...document.querySelectorAll('nav.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === text)

  await say('Every section has its place in the rail', 2000)
  seen.push(`badges: ${[...document.querySelectorAll('.section-rail-item')].map((b) => b.getAttribute('aria-label') ?? b.textContent).join(' | ')}`)
  await pointAt(rail('Tasks'), 1600)
  await say('Its badge says what wants looking at: red where a task is overdue', 2200)
  await pointAt(null)
  await shot('mail')
  where('mail')

  await say('Calendar: a month to go to a day in, and its calendars')
  await click(rail('Calendar'))
  await sleep(1200)
  where('calendar')
  await shot('calendar')
  await say('A click hides a calendar, and shows it again')
  await click(row('Personal'))
  await sleep(1400)
  seen.push(`Personal shown: ${row('Personal')?.getAttribute('aria-pressed')}`)
  await click(row('Personal'))
  await sleep(1200)
  seen.push(`Personal shown again: ${row('Personal')?.getAttribute('aria-pressed')}`)

  await say('Tasks: their views and their lists, where the head had them')
  await press('G K', () => (keydown(document.body, 'g'), keydown(document.body, 'k')))
  await sleep(1200)
  where('tasks')
  await shot('tasks')
  await click(row('On this Mac'))
  await sleep(1200)
  seen.push(`tasks head: ${$('header h1')?.textContent}`)

  await say('People: everyone, your saved contacts, your groups')
  await press('G P', () => (keydown(document.body, 'g'), keydown(document.body, 'p')))
  await sleep(1400)
  where('people')
  await shot('people')

  await say('Feeds have a section of their own: G F')
  await press('G F', () => (keydown(document.body, 'g'), keydown(document.body, 'f')))
  await sleep(1400)
  where('feeds')
  await shot('feeds')

  await say('⌃⌘S hides the sidebar; the rail stays')
  await press('⌃⌘S', () => keydown(document.body, 's', { metaKey: true, ctrlKey: true }))
  await sleep(1200)
  seen.push(`sidebar hidden: ${!$('nav.sidebar')}, rail: ${Boolean($('.section-rail'))}`)
  await click(rail('Mail'))
  await sleep(1400)
  where('mail again')
  await press('⌃⌘S', () => keydown(document.body, 's', { metaKey: true, ctrlKey: true }))
  await sleep(1500)
  return seen
}
