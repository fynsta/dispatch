// The person panel beside the list, following the selected conversation; the time where someone is; and recipients
// suggested from all the mail on this Mac, an archived conversation's people too.
async ({ sleep, until, $, say, press, keydown, typeIn, field, recipients, top }) => {
  const seen = []
  const shown = () => $('aside.person h2')?.textContent ?? 'nobody'
  const time = () => $('aside.person .their-time')?.textContent ?? 'no time'
  const selected = () => $('.list-row[data-selected] .subject')?.textContent ?? '?'
  const suggestions = () => [...document.querySelectorAll('.suggestion')].map((s) => s.textContent.trim())
  const key = (label, k = label.toLowerCase()) => press(label, () => keydown(document.body, k))
  await until('the list', () => $('.list-row'), 10000).catch(() => null)
  await until('the person panel', () => $('aside.person .numbers'), 10000).catch(() => null)
  await sleep(1200)

  await say('The person panel, beside the list', 2000)
  seen.push(`list, ${selected()}: panel shows ${shown()}, ${time()}`)
  await say('It follows the selected conversation, and says what time it is for them')
  await key('J')
  await until('the panel to follow', () => shown() !== 'Maya Collins', 3000).catch(() => null)
  await sleep(1600)
  seen.push(`after J, ${selected()}: ${shown()}, ${time()}`)
  await key('J')
  await until('Kenji’s panel', () => /Kenji/.test(shown()), 3000).catch(() => null)
  await sleep(2200)
  seen.push(`after J, ${selected()}: ${shown()}, ${time()}`)
  await say('I hides it, and shows it again', 1400)
  await key('I')
  await sleep(1000)
  seen.push(`after I: ${shown()}`)
  await key('I')
  await sleep(1400)
  seen.push(`after I again: ${shown()}`)

  await say('Recipients come from all your mail on this Mac')
  await key('C')
  await sleep(600)
  await typeIn(field('To'), 'pri', 160)
  await sleep(1400)
  seen.push(`"pri" suggests: ${suggestions().join(' | ') || 'nothing'}`)
  await say('Priya only wrote in a conversation archived months ago', 2400)
  await press('↵', () => keydown(field('To'), 'Enter'))
  await sleep(600)
  seen.push(`To: ${recipients('To')}`)
  await typeIn(field('To'), 'k', 200)
  await sleep(1400)
  seen.push(`"k" suggests: ${suggestions().join(' | ') || 'nothing'}`)
  await press('↵', () => keydown(field('To'), 'Enter'))
  await sleep(1200)
  seen.push(`To: ${recipients('To')}`)
  await say('')
  return seen
}
