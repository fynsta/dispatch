// G S in All accounts shows every account's starred mail together: Gmail's Starred folder, and the starred mail of an
// Outlook account, which has no such folder. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, row }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')
  const go = (key) => press(`G ${key.toUpperCase()}`, () => (keydown(document.body, 'g'), keydown(document.body, key)))
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}: ${$('header h1')?.textContent}; ${subjects()}; ${$('[role=status]')?.textContent ?? ''}`)
  }

  await until('both inboxes', () => row(/Q3 numbers/) && row(/Build Days rooms/))
  seen.push(`All inboxes: ${subjects()}`)
  await say('A Gmail and an Outlook account, in All accounts', 2000)
  await say('G S shows the starred mail of both')
  await go('s')
  await until('both stars', () => row(/Team offsite/) && row(/Pitch Night/) && !row(/Q3 numbers/))
  await sleep(1500)
  seen.push(`G S: ${$('header h1')?.textContent}; ${subjects()}`)
  await say('Gmail’s Starred folder and Outlook’s starred mail, together', 2500)
  await say('')
  return seen
}
