// Anna moved a meeting the user said yes to: the update shows the time it was moved from and the mail that set it, which
// in turn shows the time since and the update.
async ({ sleep, until, $, say, click, row, press, keydown }) => {
  const seen = []
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  const card = () => $('.invite')
  const button = (name) => [...card().querySelectorAll('.invite-answers button')].find((b) => b.textContent.trim() === name)
  const original = /Invitation: Pitch review/

  if (!(await until('the original row', () => row(original)).catch(() => null))) return ['no original row', ...[...document.querySelectorAll('.list-row')].map((r) => r.textContent)]
  await say('Anna sent an invitation, and later moved the meeting', 1800)
  await click(row(original))
  if (!(await until('Yes', () => card() && button('Yes')).catch(() => null))) return [...seen, `no Yes: ${text('.invite') ?? 'no card'}`]
  await sleep(800)
  seen.push(`invitation: ${text('.invite')}`)
  await say('Yes to the first invitation', 1400)
  await click(button('Yes'))
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  if (!(await until('the update row', () => row(/Updated invitation/)).catch(() => null))) return [...seen, 'no update row']
  seen.push(`original left the inbox: ${!row(original)}`)
  await click(row(/Updated invitation/))
  await until('the mail before', () => card() && $('.invite .booked-mail')).catch(() => null)
  await sleep(800)
  seen.push(`update: ${text('.invite')}`)
  seen.push(`update says yes: ${button('Yes')?.getAttribute('aria-pressed')}`)
  await say('The update shows the time it moved from, the answer already given, and the mail before', 3200)

  await click($('.invite .booked-mail .mail-card'))
  await until('the time since', () => card() && /Changed since/.test(text('.invite'))).catch(() => null)
  await sleep(800)
  seen.push(`invitation again: ${text('.invite')}`)
  await say('The first invitation now shows the time since, and the update that moved it', 3200)
  await say('')
  return seen
}
