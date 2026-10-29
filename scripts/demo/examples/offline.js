// Offline: the mail servers go away, and what is done meanwhile shows done at once, waits by the account in the sidebar,
// and goes, in order, once they are back; mail sent offline goes then too.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, field, top, network }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const sign = () => $('.offline-sign')
  const signSays = () => sign()?.getAttribute('aria-label') ?? 'no sign'
  const toast = () => $('.toast')?.textContent ?? 'no toast'
  const palette = () => [...document.querySelectorAll('.palette-item')].map((i) => i.textContent)
  /** Waits until `check` holds, for up to `ms`. */
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }

  await say('Dispatch, online', 1800)
  seen.push(`online: ${subjects().join(', ')}; ${signSays()}`)

  await say('The connection drops…')
  await network(false)
  await sleep(800)
  await say('…and triage goes on: E marks “Q3 numbers” done')
  await press('E', () => keydown(document.body, 'e'))
  await until(() => sign())
  await sleep(600)
  seen.push(`after E: ${subjects().slice(0, 3).join(', ')}…; toast: ${toast()}; ${signSays()}`)
  await say('It leaves the list at once; the cloud by the account says it is offline', 2600)
  await say('S stars “Northwind kickoff”')
  await press('S', () => keydown(document.body, 's'))
  await sleep(900)
  seen.push(`after S: ${signSays()}`)

  await say('Mail on this Mac still opens, from the copy')
  for (let i = 0; i < 5; i++) await press('J', () => keydown(document.body, 'j'))
  seen.push(`selected: ${$('.list-row[data-selected] .subject')?.textContent}`)
  await press('↵', () => keydown(document.body, 'Enter'))
  await until(() => $('.reader .plain'))
  seen.push(`reading: ${$('.reader h1, .reader h2')?.textContent}: ${$('.reader .plain').textContent.slice(0, 40)}`)
  await sleep(2600)
  await press('U', () => keydown(document.body, 'u'))
  await sleep(600)

  await say('A message sent offline waits too')
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'lena@test.local')
  await typeIn(field('Subject'), 'Offsite: the second week')
  await typeIn(top(), 'Hi Lena,\n\nthe second week works best for me.', 32)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  // Sending waits five seconds for Undo.
  await until(() => /Not sent yet/.test(toast()), 12000)
  seen.push(`sent offline: ${toast()}`)
  await sleep(2200)
  seen.push(`then: ${signSays()}`)

  await say('The cloud lists what waits, to call off, or to try again')
  await click(sign())
  await sleep(1800)
  seen.push(`waiting: ${palette().join(' | ')}`)
  await press('Esc', () => keyHere('Escape'))

  await say('The connection is back')
  await network(true)
  await click(sign())
  await sleep(700)
  await click([...document.querySelectorAll('.palette-item')].find((i) => /Try again now/.test(i.textContent)))
  await until(() => !sign(), 20000)
  await until(() => /is back|Sent/.test(toast()), 10000)
  seen.push(`back: ${toast()}; ${signSays()}`)
  await say('What waited is done, in order, and the message has gone', 2600)
  await until(() => /Sent “Offsite/.test(toast()), 15000).catch(() => {})
  seen.push(`then: ${toast()}`)
  await sleep(1500)

  await say('“Q3 numbers” is in Done on the server')
  await press('G E', () => (keydown(document.body, 'g'), keydown(document.body, 'e')))
  await until(() => subjects().includes('Q3 numbers'))
  seen.push(`Done: ${subjects().join(', ')}`)
  await sleep(2200)
  await say('')
  return seen
}
