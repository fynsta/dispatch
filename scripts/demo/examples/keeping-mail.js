// Mail that isn't lost by accident: a draft written offline is kept on this Mac and goes to Drafts once the server is
// back, and # in Trash asks before it deletes for good.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, field, top, network }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const toast = () => $('.toast')?.textContent ?? 'no toast'
  const until = async (check, ms = 40000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }

  await say('Writing while the connection is gone', 1800)
  await network(false)
  await sleep(600)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'lena@test.local')
  await typeIn(field('Subject'), 'Offsite: second week works')
  await typeIn(top(), 'Hi Lena,\n\nthe second week works for me. Shall I book the train?', 30)
  await sleep(2600)
  seen.push(`status: ${$('.composer-foot .muted')?.textContent}`)
  await say('Drafts can’t be reached, so the draft is kept on this Mac', 2400)
  await press('Esc', () => keyHere('Escape'))
  await until(() => !$('.composer'))
  await sleep(400)
  seen.push(`closed, toast: ${toast()}`)
  await say('Closing doesn’t lose it', 2400)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await sleep(500)
  await typeIn(document.activeElement, 'offsite', 60)
  await sleep(500)
  seen.push(`palette: ${[...document.querySelectorAll('.palette-item')].map((i) => i.textContent).filter((t) => t.includes('Offsite')).join(' | ')}`)
  await say('⌘K lists it, to open again', 2400)
  keydown(document.body, 'Escape')
  await sleep(400)

  await say('The connection comes back…')
  await network(true)
  await until(() => /is in Drafts now/.test(toast()))
  seen.push(`back online, toast: ${toast()}`)
  await say('…and the draft goes to Drafts', 2400)
  await press('G D', () => (keydown(document.body, 'g'), keydown(document.body, 'd')))
  await until(() => subjects().some((s) => s.includes('Offsite: second week')))
  seen.push(`Drafts: ${subjects().join(', ')}`)
  await sleep(1500)

  await say('In Trash, # deletes for good, so it asks first')
  await press('G #', () => (keydown(document.body, 'g'), keydown(document.body, '#')))
  await until(() => subjects().length === 1)
  seen.push(`Trash: ${subjects().join(', ')}`)
  await sleep(800)
  await press('#', () => keydown(document.body, '#'))
  await sleep(500)
  seen.push(`asked: ${$('[role=alertdialog]')?.getAttribute('aria-label') ?? 'nothing'}`)
  await say('Esc keeps it', 2200)
  await press('Esc', () => keydown($('[role=alertdialog]'), 'Escape'))
  await sleep(600)
  seen.push(`after Esc: ${subjects().join(', ')}`)
  await press('#', () => keydown(document.body, '#'))
  await sleep(900)
  await say('Delete for good, and no Undo pretending otherwise')
  await click(button(/Delete for good/))
  await until(() => subjects().length === 0)
  seen.push(`after deleting: ${subjects().length} left; toast: ${toast()}`)
  await sleep(2200)
  await say('')
  return seen
}
