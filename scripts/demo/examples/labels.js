// Gmail labels as labels: a conversation shows the labels it has, L puts more on it and takes them off without moving it,
// a new name makes a label, and Z puts them back. Run with PROVIDERS=1, against the Gmail stand-in in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, reveal, row }) => {
  const seen = []
  const input = () => $('.palette-input input')
  // Each palette row: ✓ on all, – on some, · on none, and its name.
  const choices = () =>
    [...document.querySelectorAll('.palette-item')]
      .map((i) => `${i.querySelector('.check') ? (i.querySelector('.check[data-on] .lucide-check') ? '✓' : i.querySelector('.check[data-on]') ? '–' : '·') + ' ' : ''}${i.querySelector('span:not(.check)')?.textContent}`)
      .join(', ')
  const item = (name) => [...document.querySelectorAll('.palette-item')].find((i) => i.querySelector('span:not(.check)')?.textContent === name)
  const labelsOf = (re) => [...(row(re)?.querySelectorAll('.tag.label') ?? [])].map((t) => t.textContent).join(', ') || '(none)'
  const list = () => [...document.querySelectorAll('.list-row')].map((r) => `${r.querySelector('.subject').textContent} [${[...r.querySelectorAll('.tag.label')].map((t) => t.textContent).join(', ')}]`).join('; ')
  const sidebarRow = (name) => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const label = () => press('L', () => keydown(document.body, 'l'))
  const escape = () => press('esc', () => keyHere('Escape'))
  // The backend keeps real time while the page runs faster: wait for what it does by what shows.
  async function until(what, ready, ms = 10000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await say('In Gmail, a conversation can have several labels', 2200)
  seen.push(`inbox: ${list()}`)
  await say('Dispatch shows them beside the subject, in Gmail’s colors', 2400)

  await say('Select the flight booking, and press L')
  for (let i = 0; i < 3; i++) await press('J', () => keydown(document.body, 'j'))
  await label()
  await sleep(700)
  seen.push(`L on the flight: ${choices()}`)
  await say('A check by each label it has', 1800)

  await say('Pick one to put it on: Receipts')
  await typeIn(input(), 'Rec', 120)
  await sleep(400)
  await press('↵', () => keyHere('Enter'))
  await until('the list again', () => item('Work'))
  await sleep(600)
  seen.push(`after Receipts: ${labelsOf(/Your flight to Lisbon/)}; toast “${toast()}”; palette ${choices()}`)
  await say('The list stays open for the next: Work as well')
  await click(item('Work'))
  await until('the list again', () => item('Work'))
  await sleep(600)
  seen.push(`after Work: ${labelsOf(/Your flight to Lisbon/)}; palette ${choices()}`)
  await escape()
  await sleep(400)
  await say('Nothing moved: it is still in the inbox, now with three labels', 2600)
  seen.push(`inbox: ${list()}`)

  await say('A click on a label shows its list: Receipts')
  await click([...row(/Your flight to Lisbon/).querySelectorAll('.tag.label')].find((t) => t.textContent === 'Receipts'))
  await until('Receipts', () => row(/Your flight to Lisbon/))
  await sleep(800)
  seen.push(`Receipts: ${list()}; sidebar on ${$('.sidebar .item.on .name')?.textContent}`)
  await click(row(/Your flight to Lisbon/))
  await until('the conversation', () => $('.reader-page h1 .tag.label'))
  await sleep(800)
  seen.push(`reading, labels above: ${[...document.querySelectorAll('.reader-page h1 .tag.label')].map((t) => t.textContent).join(', ')}`)
  await say('Reading it, its labels show above', 2200)

  await say('Picking one it has takes it off: Travel')
  await label()
  await sleep(600)
  await click(item('Travel'))
  await until('the list again', () => item('Travel'))
  await sleep(600)
  await escape()
  await sleep(600)
  seen.push(`after taking Travel off: ${[...document.querySelectorAll('.reader-page h1 .tag.label')].map((t) => t.textContent).join(', ')}`)
  await say('From the conversation too: Work')
  await click([...document.querySelectorAll('.reader-page h1 .tag.label')].find((t) => t.textContent === 'Work'))
  await until('Work', () => !$('.reader') && row(/Team offsite in May/))
  await sleep(800)
  seen.push(`Work: ${list()}`)

  await click(sidebarRow('Inbox'))
  await until('the inbox', () => row(/Northwind kickoff/))
  await sleep(600)
  await say('A name no label has makes it, and puts it on')
  await click(row(/Northwind kickoff/))
  await sleep(1000)
  await label()
  await sleep(500)
  await typeIn(input(), 'Northwind', 90)
  await sleep(600)
  seen.push(`typed Northwind: ${choices()}`)
  await press('↵', () => keyHere('Enter'))
  await until('the new label', () => item('Northwind'))
  await sleep(800)
  seen.push(`after New label: palette ${choices()}`)
  await escape()
  await press('U', () => keydown(document.body, 'u'))
  await sleep(900)
  await reveal(sidebarRow('Northwind'))
  seen.push(`Northwind in the sidebar: ${Boolean(sidebarRow('Northwind'))}; inbox: ${list()}`)
  await sleep(900)

  await say('Z takes it off again')
  await press('Z', () => keydown(document.body, 'z'))
  await until('undo', () => labelsOf(/Northwind kickoff/) === '(none)')
  await sleep(800)
  seen.push(`after Z: ${labelsOf(/Northwind kickoff/)}; toast “${toast()}”`)
  await say('Labels as labels, as in Gmail', 2200)
  await say('')
  return seen
}
