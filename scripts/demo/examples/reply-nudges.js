// Before a reply goes, the composer asks when it reaches many people or a mailing list, an address looks mistyped, or an
// outsider joins a thread inside the company. A driver is one async function given window.demo (scripts/demo/helpers.js).
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, row, field, top }) => {
  const seen = []
  const asked = () => $('.ask')?.textContent.replace(/\s+/g, ' ').trim() ?? 'nothing'
  const send = () => keyHere('Enter', { metaKey: true })
  const reply = async (subject, key) => {
    await click(row(subject))
    await sleep(900)
    await press(key.toUpperCase(), () => keydown(document.body, key))
    await sleep(900)
  }
  // Esc closes the composer, and once more goes back from the conversation to the list.
  const close = async () => {
    keyHere('Escape')
    await sleep(900)
    if (!$('.list-row')) (keydown(document.body, 'Escape'), await sleep(700))
  }

  await sleep(2500)
  await say('Reply nudges', 1500)
  await say('Reply all to a message with many people')
  await reply(/All hands/, 'a')
  await typeIn(top(), 'Works for me!', 30)
  await press('⌘↵', send)
  seen.push(`many: ${asked()}`)
  await say('It asks before everyone gets it', 2200)
  await say('R replies to the sender only')
  await press('R', () => keyHere('r'))
  seen.push(`after R: ${asked()}, cc: ${[...document.querySelectorAll('.composer .recipient')].length} recipients`)
  await sleep(1200)
  await close()

  await say('A reply to a mailing list message')
  await reply(/Release notes/, 'r')
  await typeIn(top(), 'Thanks, Jonas!', 30)
  await press('⌘↵', send)
  seen.push(`list: ${asked()}`)
  await say('It says who gets it before sending', 2200)
  await press('R', () => keyHere('r'))
  seen.push(`after R: ${[...document.querySelectorAll('.composer .recipient')].map((r) => r.getAttribute('title'))}`)
  await sleep(1200)
  await close()

  await say('An address that looks mistyped')
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'lena.vogl@test.local, ')
  await typeIn(field('Subject'), 'Friday')
  await typeIn(top(), 'Hi Lena, see you Friday.', 30)
  await press('⌘↵', send)
  seen.push(`typo: ${asked()}`)
  await say('It offers the address you write to often', 2400)
  await press('U', () => keyHere('u'))
  seen.push(`after U: ${[...document.querySelectorAll('.composer .recipient')].map((r) => r.getAttribute('title'))}`)
  await sleep(1200)
  await close()
  await sleep(500)
  keydown(document.body, 'Escape')
  await sleep(500)

  await say('A new outsider in an internal thread')
  await reply(/Contract draft/, 'a')
  await typeIn(field('Cc'), 'sam@partner.example, ')
  await typeIn(top(), 'Looping Sam in.', 30)
  await press('⌘↵', send)
  seen.push(`external: ${asked()}`)
  await say('It names them', 2400)
  await say('↵ sends anyway')
  await press('↵', () => document.activeElement.click())
  seen.push(`then: ${asked()}`)
  await sleep(6800)
  await say('')
  return seen
}
