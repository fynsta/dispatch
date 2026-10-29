// On Gmail, E in a label's view takes the conversation out of the inbox and leaves its label: it stays in Work's list.
// Run with PROVIDERS=1, against the Gmail stand-in in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')
  const sidebarRow = (name) => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  async function until(what, ready, ms = 10000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await until('the inbox', () => row(/Team offsite/))
  seen.push(`inbox: ${subjects()}`)
  await say('“Team offsite” is in the inbox, labelled Work', 2000)
  await say('In the Work label, E marks it done')
  await click(sidebarRow('Work'))
  await until('Work', () => row(/Team offsite/) && !row(/Q3 numbers/))
  await sleep(800)
  seen.push(`Work: ${subjects()}`)
  await press('E', () => keydown(document.body, 'e'))
  await sleep(1500)
  seen.push(`after E: ${toast()}; Work shows: ${subjects() || 'nothing'}; selected: ${$('.list-row[data-selected] .subject')?.textContent ?? 'none'}`)
  await say('It stays in Work’s list, and E goes on to the next…')
  await say('…but it has left the inbox')
  await click(sidebarRow('Inbox'))
  await until('the inbox', () => row(/Q3 numbers/))
  await sleep(1200)
  seen.push(`inbox: ${subjects()}`)
  await say('Back in Work, it is still there')
  await click(sidebarRow('Work'))
  await until('Work', () => !row(/Q3 numbers/))
  await sleep(1500)
  seen.push(`Work again: ${subjects() || 'nothing'}`)
  await say('')
  return seen
}
