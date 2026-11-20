// Dispatch on the Mac: what Shortcuts' actions read, asked as the actions ask it, before and after a message is read
// here; and Settings → General putting the mail kept on this Mac into Spotlight, which finds it by its words, and taking
// it out again. Spotlight is the stand-in (test/fake-spotlight.ts), and Handoff needs a second device, so neither shows
// itself: the captions say what each holds.
async ({ sleep, $, say, press, keydown, click, pointAt, row, shortcut, spotlight }) => {
  const seen = []
  const subjects = (found) => found.map((m) => m.subject).join(', ')

  await say('Shortcuts: Dispatch’s actions read what it has', 2000)
  const before = await shortcut('unread')
  seen.push(`Get Unread Count: ${JSON.stringify(before)}`)
  await say(`Get Unread Count → ${before.unread}`, 2200)
  const found = await shortcut('find', { q: 'is:unread', limit: '5' })
  seen.push(`Find Messages is:unread: ${subjects(found.messages)} (${found.messages.map((m) => m.link).join(' ')})`)
  await say(`Find Messages “is:unread” → ${subjects(found.messages)}`, 3200)

  await say('Read one here…')
  await click(row(/Keys for the flat/))
  await sleep(1500)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1200)
  const after = await shortcut('unread')
  seen.push(`Get Unread Count after reading: ${JSON.stringify(after)}`)
  await say(`…and Get Unread Count → ${after.unread}`, 2400)

  await say('Spotlight: Settings → General', 1600)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(1200)
  const toggle = () => [...document.querySelectorAll('label.switch')].find((s) => s.textContent.includes('Spotlight'))?.querySelector('input')
  seen.push(`switch: ${toggle()?.closest('label').textContent.trim()}, on: ${toggle()?.checked}`)
  await pointAt(toggle())
  await say('Show mail in Spotlight', 1800)
  await click(toggle())
  await sleep(2500)
  seen.push(`switched on: ${toggle()?.checked}`)
  const ramen = await spotlight('ramen')
  seen.push(`Spotlight "ramen": ${ramen.map((i) => `${i.subject} → ${i.id}`).join('; ')}`)
  await say(`Spotlight finds “ramen” → ${subjects(ramen)}`, 3000)
  await say('Opening it opens the conversation in Dispatch', 2400)

  await click(toggle())
  await sleep(2500)
  const gone = await spotlight('ramen')
  seen.push(`switched off: ${toggle()?.checked}, Spotlight "ramen": ${gone.length} items`)
  await say('Off again, Dispatch takes its mail out of Spotlight', 2600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  return seen
}
