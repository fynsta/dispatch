async ({ sleep, until, $, say, press, keydown, typeIn, click, row, pointAt }) => {
  const seen = []
  const section = (name) => [...document.querySelectorAll('.nav-group')].find((s) => s.querySelector('.nav-group-head .name')?.textContent === name)
  const folder = (account, name) => [...(section(account)?.querySelectorAll('.item') ?? [])].find((i) => i.querySelector('.name')?.textContent === name)
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')
  const show = async (account, name) => {
    await click(folder(account, name))
    await until(name, () => folder(account, name).getAttribute('aria-current'))
    await sleep(900)
    seen.push(`${account} ${name}: ${subjects()}`)
  }
  const pick = async (typed) => {
    await press('V', () => keydown(document.body, 'v'))
    const picker = await until('the folder picker', () => $('.palette-input input'))
    await typeIn(picker, typed, 60)
    await sleep(500)
    seen.push(`picker: ${[...document.querySelectorAll('.palette-item')].map((i) => i.textContent).join(' | ')}`)
    return picker
  }
  const toastSays = (text) => until(text, () => [...document.querySelectorAll('[role=status], .toast')].some((e) => e.textContent.includes(text)))

  const HOME = 'mila@test.local'
  const STUDIO = 'mila@studio.test'
  await until('both accounts', () => folder(STUDIO, 'Clients') && folder(HOME, 'Inbox'))
  await show(HOME, 'Inbox')

  await say('Work mail that came to the private address')
  await click(row(/Logo sketches/))
  await sleep(600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  const moving = await pick('Clients')
  await say('V finds the folders of every account')
  await press('↵', () => keydown(moving, 'Enter'))
  await toastSays('Moved to Clients')
  await say('It leaves this account…')
  await show(STUDIO, 'Clients')
  await say('…and is in the other one')

  await show(HOME, 'Inbox')
  await say('Or drag it there')
  const rent = await until('the rent', () => row(/Studio rent/))
  const carried = new DataTransfer()
  const fire = (el, type, altKey = false) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: carried, altKey }))
  const dragTo = async (from, to, altKey) => {
    await pointAt(from)
    fire(from, 'dragstart')
    await pointAt(to)
    for (let t = 0; t < 1200; t += 50) (fire(to, 'dragover', altKey), await sleep(50))
    seen.push(`over ${to.textContent}: ${to.className}`)
    fire(to, 'drop', altKey)
    fire(from, 'dragend')
    await pointAt(null)
  }
  await dragTo(rent, folder(STUDIO, 'Inbox'), false)
  await toastSays('Moved to Inbox')
  seen.push(`${HOME} Inbox: ${subjects()}`)

  await say('Z brings it back')
  await press('Z', () => keydown(document.body, 'z'))
  await until('the rent back', () => row(/Studio rent/))
  await sleep(700)
  seen.push(`after Z: ${subjects()}`)

  await say('⌥↵ copies it instead')
  await click(row(/Quote for the posters/))
  await sleep(600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  const copying = await pick('Clients')
  await press('⌥↵', () => keydown(copying, 'Enter', { altKey: true }))
  await toastSays('Copied to Clients')
  await sleep(900)
  seen.push(`${HOME} Inbox: ${subjects()}`)
  await show(STUDIO, 'Clients')
  await say('The original stays, the copy is here', 2500)
  await show(HOME, 'Trash')
  await say('What was moved away can still be found in Trash', 2500)
  return seen
}
