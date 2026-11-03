// The copy first, the server behind (docs/COPY-FIRST.md), for people: with the mail server away, blocking someone shows at
// once and her mail goes to Trash; the filter waits for the account, which the sidebar shows offline, and is made once it
// is back.
async ({ sleep, $, say, press, keydown, click, network }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const sign = () => $('.offline-sign')
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const menu = () => [...document.querySelectorAll('.context-menu button')].map((b) => b.textContent)
  const choose = (label) => click([...document.querySelectorAll('.context-menu button')].find((b) => b.textContent.startsWith(label)))
  const key = (label, k = label.toLowerCase()) => press(label, () => keydown(document.body, k))
  // The backend keeps real time while the page runs faster: wait for what it does by what shows.
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  // Every toast that shows, as one may replace another before it is read.
  const toasts = new Set()
  new MutationObserver(() => toast() && toasts.add(toast())).observe(document.body, { subtree: true, childList: true, characterData: true })

  await until('the inbox', () => $('.list-row'))
  await sleep(1200)
  seen.push(`inbox: ${subjects().join(', ')}`)

  await say('The mail server goes away', 1800)
  await network(false)
  const rowOf = (re) => [...document.querySelectorAll('.list-row')].find((r) => re.test(r.textContent))
  await until('“Q3 numbers”', () => rowOf(/Q3 numbers/))
  await say('E marks “Q3 numbers” done, offline')
  await click(rowOf(/Q3 numbers/))
  await sleep(600)
  await key('E')
  await until('the offline sign', () => sign())
  seen.push(`offline: ${sign().getAttribute('aria-label')}`)

  // E opens the next conversation, Mira's.
  await until('“Logo drafts”', () => /Logo drafts/.test($('.reader h1, .reader h2')?.textContent ?? '') || rowOf(/Logo drafts/))
  if (rowOf(/Logo drafts/)) await click(rowOf(/Logo drafts/))
  await say('Mira keeps sending logo drafts', 1600)
  await sleep(600)
  await key('.')
  await sleep(900)
  await say('Block, with the server away')
  await choose('Block')
  await until('the block', () => /^Blocked Mira/.test(toast()))
  seen.push(`toast: ${toast()}`)
  seen.push(`inbox: ${subjects().join(', ')}`)
  await say('She is blocked at once, and her mail is in Trash', 2200)
  await say('The filter waits for the account, as the cloud by it says', 2400)

  await say('The server is back')
  await network(true)
  // Unless it noticed by itself already, the cloud by the account tries again now.
  if (sign()) {
    await click(sign())
    await sleep(700)
    const again = [...document.querySelectorAll('.palette-item')].find((i) => /Try again now/.test(i.textContent))
    if (again) await click(again)
  }
  await until('the account back', () => !sign())
  await until('the account’s notice', () => /is back/.test(toast()))
  seen.push(`back: ${toast()}`)
  await say('…and the filter is made: her mail goes to Trash from now on', 2600)

  await say('Settings lists her as blocked')
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  const section = () => [...document.querySelectorAll('.settings-window nav button, [role=tab], .sections button, nav button')].find((b) => b.textContent.trim() === 'Views')
  await until('Settings', section)
  await click(section())
  await sleep(1200)
  seen.push(`blocked: ${[...document.querySelectorAll('.set-aside li')].map((l) => l.textContent).join(', ')}`)
  await sleep(1500)
  await say('')
  seen.push(`toasts: ${[...toasts].join(' | ')}`)
  return seen
}
