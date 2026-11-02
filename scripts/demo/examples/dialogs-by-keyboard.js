// Dialogs by keyboard: a task's due and repeat pickers, and the question which occurrences of a repeating event to
// delete, each worked with keys alone. Tab stays inside each dialog, which takes the focus as it opens.
async ({ sleep, $, say, press, keydown, typeIn }) => {
  const seen = []
  const body = document.body
  const key = (k, modifiers) => keydown(body, k, modifiers)
  const here = (k, modifiers) => keydown(document.activeElement ?? body, k, modifiers)
  const dialog = () => $('[aria-modal="true"]')
  const focusIn = () => (dialog()?.contains(document.activeElement) ? `focus in “${dialog().getAttribute('aria-label')}”` : 'focus outside the dialog')
  const options = () => [...document.querySelectorAll('.palette .palette-item')].map((n) => n.textContent.trim())
  const picked = () => $('.palette .palette-item[data-selected]')?.textContent.trim()
  const task = (re) => [...document.querySelectorAll('.tasks-list .task')].find((t) => re.test(t.textContent))
  const wait = async (check, timeout = 45000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return true
    return false
  }

  await say('Dialogs, by keyboard alone', 1800)
  await wait(() => $('.list-row'))
  await press('G K', () => (key('g'), key('k')))
  await wait(() => task(/plants/))
  await sleep(900)
  task(/plants/).querySelector('.task-title').click()
  await sleep(700)

  await say('R picks how a task repeats; typing “2 weeks” reads it')
  await press('R', () => key('r'))
  await wait(() => $('[aria-modal="true"] input'))
  seen.push(`repeat picker: ${dialog()?.getAttribute('aria-label')}; ${focusIn()}`)
  await typeIn($('[aria-modal="true"] input'), '2 weeks', 60)
  await sleep(500)
  seen.push(`it offers ${options().join(' | ')}`)
  await sleep(1200)
  await press('↵', () => here('Enter'))
  await wait(() => !dialog())
  await sleep(1400)
  seen.push(`after ↵: ${task(/plants/)?.textContent}`)

  await say('H picks when it is due')
  await press('H', () => key('h'))
  await wait(() => $('[aria-modal="true"] input'))
  seen.push(`due picker: ${focusIn()}; offers ${options().join(' | ')}`)
  await sleep(1000)
  await say('Tab stays in the picker', 1600)
  await press('Tab', () => here('Tab'))
  await press('Tab', () => here('Tab'))
  seen.push(`after Tab Tab: ${focusIn()}`)
  await say('↓ goes through the choices, ↵ takes one')
  await press('↓', () => here('ArrowDown'))
  await press('↓', () => here('ArrowDown'))
  seen.push(`picked: ${picked()}`)
  await sleep(600)
  await press('↵', () => here('Enter'))
  await wait(() => !dialog())
  await sleep(1400)
  seen.push(`after ↵: ${[...document.querySelectorAll('.tasks-list .task')].map((t) => t.textContent).join(' | ')}`)

  await say('A repeating event asks which ones to delete')
  await press('G C', () => (key('g'), key('c')))
  await wait(() => [...document.querySelectorAll('.week .event')].some((e) => /Standup/.test(e.textContent)))
  await sleep(900)
  const standups = () => [...document.querySelectorAll('.week .event:not(.ghost)')].filter((e) => /Standup/.test(e.textContent))
  const before = standups().length
  standups().at(-2).click()
  await wait(() => /Standup/.test($('.event-detail h2')?.textContent ?? ''))
  await sleep(900)
  await press('#', () => key('#'))
  await wait(() => $('[role="alertdialog"]'))
  seen.push(`asked: ${$('[role="alertdialog"] h2')?.textContent} – ${[...document.querySelectorAll('[role="alertdialog"] .confirm-actions button')].map((b) => b.textContent).join(' | ')}; ${focusIn()}`)
  await say('Tab from the last answer comes round to the first, never behind it', 2200)
  await press('Tab', () => here('Tab'))
  seen.push(`after Tab: ${focusIn()}, on ${document.activeElement?.textContent}`)
  await sleep(800)
  await say('F deletes this one and those after it')
  await press('F', () => here('f'))
  await wait(() => standups().length < before)
  await sleep(1400)
  seen.push(`standups this week: ${before} before, ${standups().length} after`)
  await say('Esc closes, and the focus goes back where it was', 2000)
  await press('Esc', () => key('Escape'))
  await sleep(1000)
  return seen
}
