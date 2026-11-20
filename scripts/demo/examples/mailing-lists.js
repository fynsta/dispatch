// Mail that came through a mailing list says which after its sender; ⇧L replies to the list rather than the sender, and
// ⌘K mutes the whole list: its mail leaves the inbox, and what it sends later goes straight to Done.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, row, field, recipients, top, setValue, deliver }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  const via = () => $('.reader .reader-who .via')?.textContent ?? 'nothing'
  const toast = () => $('.toast')?.textContent.trim() ?? ''

  await until('the inbox', () => row(/Async closures/) && row(/Team offsite/)).catch(() => null)
  await say('Mail from a mailing list', 1600)
  await click(row(/Async closures/))
  await until('the list’s name', () => $('.reader .reader-who .via')).catch(() => null)
  await sleep(600)
  seen.push(`after the sender: ${via()}`)
  await say('says which list it came through, after its sender', 2200)

  await say('⇧L replies to the list, not to the sender')
  await press('⇧L', () => keydown(document.body, 'L', { shiftKey: true }))
  await until('the composer', () => field('To')).catch(() => null)
  await sleep(700)
  seen.push(`reply to: ${recipients('To')}`)
  await typeIn(top(), 'Moved our scheduler over last week, works well!', 38)
  await say('Sent to the list’s address')
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  // Sending waits five seconds for Undo.
  await sleep(6500)

  await say('Too much list mail? Mute the whole list', 1800)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await typeIn($('.palette-input input'), 'mute list', 70)
  await sleep(600)
  seen.push(`palette: ${[...document.querySelectorAll('.palette-item > span:first-child')].map((s) => s.textContent).slice(0, 3).join(' | ')}`)
  await press('↵', () => keyHere('Enter'))
  await until('the muted toast', () => /Muted Rust users/.test(toast())).catch(() => null)
  seen.push(`toast: ${toast()}`)
  await until('the list’s mail gone', () => !row(/Weekly what-are-you/)).catch(() => null)
  await sleep(800)
  seen.push(`inbox: ${rows().join(' | ')}`)
  await say('Its mail in the inbox is done', 2200)

  await say('New mail from the list goes straight to Done')
  await deliver({ to: 'mila@test.local', from: 'Mara Klein <mara@lists.test.local>', subject: 'Release party on Friday', text: 'Who is coming?', headers: ['List-Id: Rust users <rust-users.lists.test.local>'] })
  await deliver({ to: 'mila@test.local', from: 'Lena Vogel <lena@test.local>', subject: 'Offsite: week two it is', text: 'Booked!' })
  await until('the new mail', () => row(/week two/)).catch(() => null)
  await sleep(2500)
  seen.push(`inbox after new mail: ${rows().join(' | ')}`)
  await say('…while mail from people still comes in', 2400)
  await say('')
  return seen
}
