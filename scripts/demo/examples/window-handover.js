// A draft's window closes at once on Send, Esc and Discard: the main window sends, and the server keeps the draft or lets
// its copy in Drafts go, the newest one, even one the window was still saving (which the tests show; the test servers
// save too quickly to catch here). Drafts holds the one closed with Esc, and nothing left over by the others.
async ({ sleep, $, say, press, keydown, typeIn, click, nextWindow, showWindow, showing, inWindow }) => {
  const seen = []
  const until = async (test, ms = 10000) => {
    for (let waited = 0; waited < ms; waited += 20) {
      if (test()) return true
      await sleep(20)
    }
    return false
  }
  const place = { left: innerWidth * 0.29, top: innerHeight * 0.1, width: innerWidth * 0.42, height: innerHeight * 0.74 }

  /** A new message in a window of its own, written and saved to Drafts. */
  async function write(subject, text) {
    await press('⇧C', () => keydown(document.body, 'C', { shiftKey: true }))
    const id = await nextWindow()
    const win = await showWindow(id, place)
    const w = inWindow(win)
    await typeIn(w.field('To'), 'anna@test.local')
    await press('↵', () => keydown(w.field('To'), 'Enter'))
    await typeIn(w.field('Subject'), subject)
    await typeIn(w.top(), text, 30)
    const mark = () => win.document.querySelector('.composer-foot .draft-mark')?.getAttribute('aria-label') ?? 'no mark'
    await until(() => mark() !== 'no mark')
    return { id, win, w, mark }
  }
  const closesIn = async (id) => {
    const start = performance.now()
    await until(() => !showing(id))
    return `${showing(id) ? 'still open' : `closed in ${Math.round(performance.now() - start)} ms`}`
  }

  await say('A draft in a window of its own', 1400)
  const one = await write('Lunch on Friday?', 'Hi Anna,\n\nshall we try the new place on Friday?')
  await say('Send', 1000)
  one.w.body().focus()
  let at = ''
  await press('⌘↵', () => ((at = one.mark()), one.w.keyHere('Enter', { metaKey: true })))
  seen.push(`Send, the mark saying ${at}: ${await closesIn(one.id)}`)
  await say('The window closes at once; the main window sends it', 2400)
  await sleep(6500)

  await say('Esc closes at once too, and the draft goes to Drafts', 1600)
  const two = await write('Notes for Monday', 'A few thoughts before the meeting.')
  two.w.body().focus()
  await press('Esc', () => ((at = two.mark()), two.w.keyHere('Escape')))
  seen.push(`Esc, the mark saying ${at}: ${await closesIn(two.id)}`)
  await sleep(1800)

  await say('So does Discard', 1400)
  const three = await write('Never mind', 'Scratch that.')
  await click(three.win.document.querySelector('.composer-foot button[aria-label="Discard"]'))
  await sleep(500)
  at = three.mark()
  await click([...three.win.document.querySelectorAll('[role=alertdialog] button')].find((b) => /Discard/.test(b.textContent)))
  seen.push(`Discard, the mark saying ${at}: ${await closesIn(three.id)}`)
  await sleep(1500)

  await say('Drafts holds only the one kept', 1600)
  await click([...document.querySelectorAll('.sidebar a, .sidebar button, .sidebar [role=treeitem]')].find((e) => /^Drafts/.test(e.textContent.trim())))
  await until(() => document.querySelectorAll('.row').length > 0, 6000)
  await sleep(2500)
  seen.push(`Drafts: ${[...document.querySelectorAll('.row')].map((r) => r.querySelector('.subject')?.textContent ?? r.textContent.trim().slice(0, 60)).join(' | ')}`)
  await say('')
  return seen
}
