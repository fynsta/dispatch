// Answering a repeating invitation in the calendar: Y asks whether for this occurrence or all of them. T says yes to one;
// then N with A says no to all, and the one answered apart keeps its yes. Mailpit holds the answers Lena was sent.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const waitFor = async (test, timeout = 15000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const standups = () => [...document.querySelectorAll('.week .event')].filter((e) => /standup/.test(e.textContent))
  const going = () => $('.event-going button[aria-pressed="true"]')?.textContent.trim() ?? 'none'
  const open = async (n) => {
    await click(standups()[n])
    await waitFor(() => $('.event-going'))
    await sleep(600)
  }
  const pick = async (letter, label) => {
    await waitFor(() => $('[role="alertdialog"]'))
    seen.push(`asked: ${$('[role="alertdialog"] h2')?.textContent} – ${[...document.querySelectorAll('[role="alertdialog"] .confirm-actions button')].map((b) => b.textContent.trim()).join(' | ')}`)
    await sleep(1400)
    await press(label, () => keydown($('[role="alertdialog"]'), letter))
  }

  await press('G C', () => (key('g'), key('c')))
  await waitFor(() => standups().length >= 5)
  await sleep(600)
  await say('Lena invites to a standup every day this week', 2200)

  await open(2)
  await press('Y', () => key('y'))
  await say('Y asks: this event, or all of them?', 1200)
  await pick('t', 'T')
  await waitFor(() => going() === 'Yes')
  await sleep(800)
  seen.push(`third after T: ${going()}`)
  await say('T says yes to this one alone', 2200)

  await open(0)
  await press('N', () => key('n'))
  await pick('a', 'A')
  await waitFor(() => standups().length === 1)
  await sleep(800)
  seen.push(`left after A: ${standups().map((e) => e.closest('.week-day, [data-day]')?.getAttribute('data-day') ?? e.textContent.trim()).join(', ')}`)
  await say('A says no to all of them, which leave the week…', 2400)
  await open(0)
  seen.push(`left one: ${going()}`)
  await say('…but the one answered on its own keeps its yes', 2800)
  await sleep(6500)
  await say('')
  return seen
}
