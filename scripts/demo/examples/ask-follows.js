// Ask your mail (⌘J from the list) searching again for what the mail it read points to: the booking found for the flight
// gives only a code, and the seat is in mail that names only that code. The provider is a stand-in for Anthropic
// (scripts/demo/ai-stub.mjs) answering with the seed's replies.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn }) => {
  const seen = []
  const searched = () => [...document.querySelectorAll('.ask-mail .palette-item.small')].map((p) => p.textContent).join('')

  await say('⌘J from the list asks all your mail', 1500)
  await press('⌘J', () => keydown(document.body, 'j', { metaKey: true }))
  await sleep(400)
  await typeIn($('.ask-mail input'), 'Which seat do I have on my flight to SF?', 45)
  await press('↵', () => keyHere('Enter'))
  await until('the first search', () => searched()).catch(() => null)
  seen.push(`first: ${searched()}`)
  await say('The booking it found gives a code, so it searches for that too')
  await until('the answer', () => $('.ask-answer') && !$('.ask-answer[aria-busy]')).catch(() => null)
  await sleep(300)
  seen.push(`then: ${searched()}`)
  seen.push(`answer: ${$('.ask-answer')?.textContent}`)
  seen.push(`read: ${[...document.querySelectorAll('.ask-source')].map((s) => s.textContent).join(' | ')}`)
  await say('…and answers from both', 3500)
  await say('')
  return seen
}
