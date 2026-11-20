// Answering a repeating invitation in the calendar: Y asks whether for this occurrence or all of them. T says yes to one;
// then N with A says no to all of them, that one too. Mailpit holds the answers Lena was sent.
async ({ sleep, until, $, say, press, keydown, click }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const standups = () => [...document.querySelectorAll('.week .event')].filter((e) => /standup/.test(e.textContent))
  const going = () => $('.event-going button[aria-pressed="true"]')?.textContent.trim() ?? 'none'
  const open = async (n) => {
    await click(standups()[n])
    await until('the answer buttons', () => $('.event-going'), 15000).catch(() => null)
    await sleep(600)
  }
  const pick = async (letter, label) => {
    await until('the dialog', () => $('[role="alertdialog"]'), 15000).catch(() => null)
    seen.push(`asked: ${$('[role="alertdialog"] h2')?.textContent} – ${[...document.querySelectorAll('[role="alertdialog"] .confirm-actions button')].map((b) => b.textContent.trim()).join(' | ')}`)
    await sleep(1400)
    await press(label, () => keydown($('[role="alertdialog"]'), letter))
  }

  await press('G C', () => (key('g'), key('c')))
  await until('the standups', () => standups().length >= 5, 15000).catch(() => null)
  await sleep(600)
  await say('Lena invites to a standup every day this week', 2200)

  await open(2)
  await press('Y', () => key('y'))
  await say('Y asks: this event, or all of them?', 1200)
  await pick('t', 'T')
  await until('Yes', () => going() === 'Yes', 15000).catch(() => null)
  await sleep(800)
  seen.push(`third after T: ${going()}`)
  await say('T says yes to this one alone', 2200)

  await open(0)
  await press('N', () => key('n'))
  await pick('a', 'A')
  await until('the standups to go', () => standups().length === 0, 15000).catch(() => null)
  await sleep(800)
  seen.push(`left after A: ${standups().length}`)
  await say('A says no to all of them, the one answered yes too, and they leave the week', 3200)
  await sleep(6500)
  await say('')
  return seen
}
