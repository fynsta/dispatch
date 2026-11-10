// Edit on an invitation: the guest changes their own reminders; the rest stays its organizer's.
async ({ sleep, $, keydown, say, press, click }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const planning = () => [...document.querySelectorAll('.week .event')].find((e) => /Q4 planning/.test(e.querySelector('.event-title')?.textContent ?? ''))
  const editor = () => $('[role="dialog"].event-editor')
  const fieldsOf = () => [...editor().querySelectorAll('[aria-label]')].map((f) => f.getAttribute('aria-label')).join(', ')

  key('g'), key('c')
  await waitFor(planning)
  await say('Lena invited me to Q4 planning', 1200)
  await click(planning())
  await waitFor(() => $('.event-detail .invite-answers, .event-detail .event-going'))
  await say('Edit works on an invitation too', 600)
  await press('E', () => key('e'))
  await waitFor(editor)
  seen.push(`editor: ${editor().querySelector('h2')?.textContent} · fields: ${fieldsOf()}`)
  await say('The rest is Lena’s; my reminders are mine', 1600)
  const select = editor().querySelector('select[aria-label="Reminder 1"]')
  await click(select)
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '30')
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await sleep(900)
  seen.push(`reminder: ${select.selectedOptions[0]?.textContent}`)
  await press('⌘↵', () => keydown(editor(), 'Enter', { metaKey: true }))
  await waitFor(() => !editor())
  await sleep(1500)
  await press('E', () => key('e'))
  await waitFor(editor)
  seen.push(`reopened: ${editor().querySelector('select[aria-label="Reminder 1"]')?.selectedOptions[0]?.textContent}`)
  await say('Saved, for me alone', 1800)
  key('Escape')
  await say('')
  return seen
}
