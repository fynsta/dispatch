// Sent names whom the mail went to, not the user who wrote it.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, row, field, top }) => {
  const seen = []
  const senders = () => [...document.querySelectorAll('.list-row .sender')].map((s) => s.textContent)
  const send = () => keyHere('Enter', { metaKey: true })

  await say('Sending a message to two people', 1800)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@test.local, ben@test.local')
  await typeIn(field('Subject'), 'Slides for Thursday')
  await typeIn(top(), 'Hi both,\n\nthe slides are ready.', 32)
  await press('⌘↵', send)
  await sleep(6500)

  await say('…and answering Lena')
  await click(row(/Team offsite/))
  await sleep(900)
  await press('R', () => keydown(document.body, 'r'))
  await sleep(700)
  await typeIn(top(), 'The second week works for me.', 32)
  await press('⌘↵', send)
  await sleep(6500)
  keydown(document.body, 'Escape')
  await sleep(500)

  await say('In Sent, each row says whom it went to')
  await press('G T', () => (keydown(document.body, 'g'), keydown(document.body, 't')))
  await until('the sent rows', () => senders().length >= 2, 10000).catch(() => null)
  await sleep(1500)
  seen.push(`Sent rows: ${JSON.stringify(senders())}`)
  await say('“To anna, ben” and “To Lena Vogel”, with their pictures', 2600)
  seen.push(`pictures: ${JSON.stringify([...document.querySelectorAll('.list-row .avatar')].map((a) => a.getAttribute('aria-label') ?? a.getAttribute('title') ?? a.textContent))}`)

  await say('The inbox still names who wrote')
  await press('G I', () => (keydown(document.body, 'g'), keydown(document.body, 'i')))
  await sleep(1500)
  seen.push(`Inbox rows: ${JSON.stringify(senders())}`)
  await sleep(1200)
  return seen
}
