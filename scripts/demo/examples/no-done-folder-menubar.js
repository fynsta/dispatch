async ({ sleep, until, say, press, shot, menuBarPopover }) => {
  const seen = []
  const frame = menuBarPopover()
  const inside = (selector) => frame.contentDocument?.querySelector(selector)
  const rows = () => frame.contentDocument?.querySelectorAll('.menubar-row').length ?? 0
  const question = () => inside('.menubar-question b')?.textContent ?? 'nothing'
  const doneInSidebar = () => [...document.querySelectorAll('nav button')].some((b) => /^Done/.test(b.textContent.trim()))
  const note = (what) => seen.push(`${what}: ${rows()} listed, asked “${question()}”, note “${inside('.menubar-note')?.textContent ?? ''}”, Done in the sidebar ${doneInSidebar()}`)
  const key = (shown, k) => press(shown, () => frame.contentWindow.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))

  await until('the menu bar rows', () => rows() === 3)
  note('at first')
  await say('The menu bar, for an account without a Done folder')
  await key('E', 'e')
  await until('the question', () => inside('.menubar-question'))
  await sleep(800)
  note('after E')
  await shot('menubar-question')
  await key('Esc', 'Escape')
  await sleep(500)
  note('after Esc')
  await say('Esc leaves the mail where it is', 1600)
  await key('E', 'e')
  await sleep(800)
  await key('↵', 'Enter')
  await until('one row fewer', () => rows() === 2)
  await until('Done in the sidebar', doneInSidebar)
  note('after ↵')
  await say('↵ makes the folder and marks it done', 1800)
  await key('E', 'e')
  await until('one more gone', () => rows() === 1)
  note('after E again')
  await say('From then on, E just works', 1800)
  return seen
}
