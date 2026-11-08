// The rail's sections are dragged into another order, which ⌘1 and on follow; a right-click hides one, as Settings →
// Sections does. Each section comes back where it was left: G M returns to the folder Mail showed.
async ({ sleep, $, say, press, keydown, click, rightClick, pointAt }) => {
  const seen = []
  const key = (k, m) => keydown(document.body, k, m)
  const go = (k) => press(`G ${k.toUpperCase()}`, () => (key('g'), key(k)))
  const rail = (name) => [...document.querySelectorAll('.section-rail-item')].find((b) => b.querySelector('.section-rail-label')?.textContent === name)
  const order = () => [...document.querySelectorAll('.section-rail-item .section-rail-label')].map((n) => n.textContent).join(', ')
  const title = () => $('header h1')?.firstChild?.textContent

  await say('The rail’s sections can be put in any order', 2000)
  seen.push(`at first: ${order()}`)

  await say('Drag Tasks above Mail')
  const carried = new DataTransfer()
  const fire = (el, type, y) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: carried, clientY: y }))
  const tasks = rail('Tasks')
  await pointAt(tasks)
  fire(tasks, 'dragstart')
  const mail = rail('Mail')
  const top = mail.getBoundingClientRect().top + 4
  await pointAt(mail)
  fire(mail, 'dragover', top)
  await sleep(1000)
  seen.push(`over Mail: ${mail.className}`)
  fire(mail, 'drop', top)
  fire(tasks, 'dragend')
  await sleep(1200)
  seen.push(`after dragging: ${order()}`)

  await say('⌘1 and on follow the rail')
  await press('⌘1', () => key('1', { metaKey: true, code: 'Digit1' }))
  await sleep(1200)
  seen.push(`⌘1 shows: ${$('.tasks-view') ? 'Tasks' : title()}`)

  await say('A right-click hides a section, as Settings does')
  await rightClick(rail('People'))
  await sleep(800)
  const hide = [...document.querySelectorAll('.context-menu button')].find((b) => b.textContent === 'Hide')
  seen.push(`People's menu: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent).join(', ')}`)
  await click(hide)
  await sleep(1200)
  seen.push(`after hiding: ${order()}`)

  await say('Each section comes back where it was left')
  await go('m')
  await sleep(900)
  await go('t')
  await sleep(1200)
  seen.push(`in Mail: ${title()}`)
  await go('k')
  await sleep(1200)
  await say('G M goes back to Mail, at Sent')
  await go('m')
  await sleep(1400)
  seen.push(`G M shows: ${title()}`)
  await pointAt(null)
  await sleep(800)
  return seen
}
