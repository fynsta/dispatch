async ({ sleep, until, $, say, press, keydown, typeIn, click, rightClick, menuItem, row, slowDown }) => {
  const seen = []
  const count = (r) => r?.querySelector('.number')?.innerText ?? 'none'
  const navItem = (name) => [...document.querySelectorAll('.side-nav a, .side-nav button, nav a, nav button')].find((el) => el.textContent.trim().replace(/\d+$/, '') === name)
  const subject = /Flat viewing/

  await say('Mark the viewing mail done')
  await rightClick(await until('the row', () => row(subject)))
  await click(await until('Done in the menu', () => menuItem(/^Done/)))
  await until('the row gone from Inbox', () => !row(subject))

  await slowDown({ moves: 8000 })
  await say('Gmail turns slow to move mail')
  await click(await until('All Mail', () => navItem('All Mail')))
  await rightClick(await until('the row in All Mail', () => row(subject)))
  await click(await until('Move to folder in the menu', () => menuItem(/^Move to folder/)))
  const picker = await until('the folder picker', () => $('.palette-input input'))
  await typeIn(picker, 'Inbox', 40)
  await sleep(300)
  await press('↵', () => keydown(picker, 'Enter'))
  await sleep(500)
  seen.push(`All Mail after the move: ${row(subject) ? 'row' : 'no row'}`)
  await say('It stays in All Mail')

  await click(await until('Inbox', () => navItem('Inbox')))
  const moved = await until('the row in Inbox', () => row(subject), 3000)
  seen.push(`Inbox right after the move: row, count ${count(moved)}`)
  await say('It shows in the Inbox at once')
  await click(moved)
  await until('the reader', () => $('.reader'))
  await say('Open it while Gmail is still moving it', 9000)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await until('the row back in the list', () => row(subject))
  await sleep(1500)
  seen.push(`Inbox after Gmail moved it: count ${count(row(subject))}`)
  await say('One message, once Gmail has moved it', 2500)
  return seen
}
