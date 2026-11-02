// All accounts' Done holds Gmail's mail out of the inbox beside the other accounts' Done, though Gmail has no Done folder.
// Run with PROVIDERS=1, against the Gmail and Microsoft stand-ins in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')
  const sidebarRow = (name) => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await until('the inbox', () => row(/Team offsite/) && row(/Q3 numbers/))
  seen.push(`inbox: ${subjects()}`)
  await say('All accounts: a Gmail account and a Microsoft one', 2000)
  await say('E marks one mail of each done')
  for (const subject of [/Team offsite/, /Q3 numbers/]) {
    await click(row(subject))
    await press('E', () => keydown(document.body, 'e'))
    await press('esc', () => keydown(document.body, 'Escape'))
    await until('the list without it', () => row(/Contract draft/) && !row(subject))
  }
  seen.push(`inbox after E: ${subjects()}`)
  // Done goes to the servers once its Undo has passed.
  await sleep(6500)
  await say('All accounts’ Done has them both')
  await click(sidebarRow('Done'))
  await until('Done', () => row(/Team offsite/) && row(/Q3 numbers/))
  seen.push(`Done: ${subjects()}`)
  await say('Gmail’s beside Microsoft’s', 3500)
  await say('')
  return seen
}
