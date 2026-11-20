// G S shows the account's starred mail on a host without a Starred folder, from the inbox and Done alike, and G H an empty
// Snoozed before anything was snoozed, rather than saying there is no such folder.
async ({ sleep, until, $, say, press, keydown, row }) => {
  const seen = []
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const title = () => document.title
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')
  const empty = () => $('.empty')?.textContent?.trim() ?? ''
  const go = (key) => press(`G ${key.toUpperCase()}`, () => (keydown(document.body, 'g'), keydown(document.body, key)))

  await until('the Q3 numbers row', () => row(/Q3 numbers/), 10000).catch(() => null)
  await say('A plain IMAP account, with no Starred folder', 1800)
  seen.push(`inbox: ${subjects()}`)
  await say('G S shows its starred mail, wherever it is')
  await go('s')
  await until('the boarding pass row', () => row(/boarding pass/), 10000).catch(() => null)
  await sleep(1200)
  seen.push(`G S: ${title()}; ${subjects()}; toast: ${toast() || 'none'}`)
  await say('G H: nothing snoozed yet, so Snoozed is empty')
  await go('h')
  await sleep(1500)
  seen.push(`G H: ${title()}; ${subjects() || empty()}; toast: ${toast() || 'none'}`)
  await say('')
  return seen
}
