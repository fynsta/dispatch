// Ask your mail (⌘J from the list) about flights: while it searches, then an answer written as a list with bold, its
// [1]s as buttons. The provider is a stand-in for Anthropic (scripts/demo/ai-stub.mjs) answering with the seed's replies.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, shot }) => {
  const seen = []

  await say('⌘J from the list asks all your mail', 1500)
  await press('⌘J', () => keydown(document.body, 'j', { metaKey: true }))
  await sleep(400)
  await typeIn($('.ask-mail input'), 'When is my flight to SF?', 45)
  await press('↵', () => keyHere('Enter'))
  await sleep(150)
  seen.push(`while searching: ${$('.ask-mail .palette-list')?.textContent.trim()}`)
  shot?.('ask-searching')
  await until('the answer', () => $('.ask-answer') && !$('.ask-answer[aria-busy]')).catch(() => null)
  await sleep(300)
  shot?.('ask-answer')
  seen.push(`answer html: ${$('.ask-answer')?.innerHTML}`)
  seen.push(`cites: ${document.querySelectorAll('.ask-answer .cite').length}`)
  await say('The answer, as a list, each fact naming where it comes from', 3500)
  await say('')
  return seen
}
