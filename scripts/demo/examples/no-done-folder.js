async ({ sleep, until, $, say, press, keydown, keyHere, click, button, palette }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list .list-row .subject')].map((s) => s.textContent)
  const question = () => $('.confirm h2')?.textContent
  const doneInSidebar = () => [...document.querySelectorAll('nav button')].some((b) => /^Done/.test(b.textContent.trim()))
  const tour = () => $('.tour-card h3')?.textContent ?? 'no tour'
  const note = (what) => seen.push(`${what}: ${subjects().length} listed, asked “${question() ?? 'nothing'}”, Done in the sidebar ${doneInSidebar()}, tour ${tour()}`)
  const key = (shown, name, modifiers) => press(shown, () => keydown(document.body, name, modifiers))

  await until('the mail', () => subjects().length === 3)
  note('at first')
  await palette('Tour: Triage')
  await until('the tour', () => tour() === 'Pick a few')
  await say('This account has no Done folder')
  await key('X', 'x')
  await key('⇧J', 'J', { shiftKey: true })
  await until('the Done step', () => tour() === 'All at once')
  await key('E', 'e')
  await until('the question', question)
  note('after E')
  await say('The first Done asks to make one', 2200)
  await press('Esc', () => keyHere('Escape'))
  await sleep(600)
  note('after Esc')
  await say('Esc leaves the mail where it is', 1800)

  await key('E', 'e')
  await until('the question', question)
  await sleep(600)
  await click(button(/^Make folder/))
  await until('the mail to go', () => subjects().length === 1)
  await until('Done in the sidebar', doneInSidebar)
  await until('the undo step', () => tour() === 'Take it back')
  note('after Make folder')
  await say('Then the mail is marked done, and the tour goes on', 2200)
  await key('Z', 'z')
  await until('the mail back', () => subjects().length === 3)
  await until('the next step', () => tour() === 'Not now')
  note('after Z')
  await say('Z brings it back', 1800)
  await click(button(/^Skip tour/))

  await key('E', 'e')
  await until('the mail to go', () => subjects().length < 3)
  note('after E again')
  await say('From then on, E just works', 2000)
  await say('')
  return seen
}
