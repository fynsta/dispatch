// The composer formats as it is written: Markdown typed turns into what it formats, the toolbar and ⌘B, ⌘I, ⌘K do the
// rest, Markdown and formatted text paste as what they show, and a Google Docs link pasted alone shows the document's name.
// Run with PROVIDERS=1, for the Google account whose Drive the stand-in answers.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, field, top, body, paste, act }) => {
  const seen = []
  const tools = (name) => $(`.rich-tools button[aria-label="${name}"]`)
  const markdown = () => body().value.split('\n\n-- \n')[0]
  const select = (words) => {
    const at = body().value.indexOf(words)
    body().setSelectionRange(at, at + words.length)
  }
  const caretAfter = (words) => {
    const at = body().value.indexOf(words) + words.length
    body().setSelectionRange(at, at)
  }

  await say('Formatting as you write', 1800)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@northwind.test')
  keyHere('Enter')
  await typeIn(field('Subject'), 'Plan for Thursday')
  await say('Markdown typed turns into what it formats')
  await typeIn(top(), 'Hi Anna,\n\nhere is the plan for **Thursday**:\n- Welcome and intros\nBudget review\nNext steps\n\n', 45)
  seen.push(`typed: ${JSON.stringify(markdown())}`)
  seen.push(`shows: bold ${body().querySelector('strong')?.textContent}, list items ${[...body().querySelectorAll('li')].map((li) => li.textContent).join(' | ')}`)
  await sleep(600)

  await say('The toolbar, or ⌘B and ⌘I')
  await act(select)('Budget review')
  await sleep(500)
  await click(tools('Bold'))
  await sleep(400)
  await act(select)('Next steps')
  await sleep(400)
  await press('⌘I', () => keyHere('i', { metaKey: true }))
  await sleep(700)
  seen.push(`formatted: ${JSON.stringify(markdown())}`)

  await say('Pasting Markdown shows what it formats')
  await act(caretAfter)('Next steps')
  keyHere('Enter')
  keyHere('Enter')
  await press('⌘V', () => paste(body(), { 'text/plain': '> The room is **booked** from 10 to 12.' }))
  await sleep(900)
  seen.push(`quote: ${body().querySelector('blockquote')?.textContent}`)

  await say('A Google Docs link pasted alone becomes the document’s name')
  keyHere('Enter')
  await typeIn(body(), 'The numbers: ', 45)
  await press('⌘V', () => paste(body(), { 'text/plain': 'https://docs.google.com/spreadsheets/d/1Q3bUdGeTnUmBeRs2026/edit?usp=sharing' }))
  seen.push(`pasted: ${body().querySelector('a:last-of-type')?.textContent}`)
  await until('the Q3 Budget link', () => /Q3 Budget/.test(markdown()), 4000).catch(() => null)
  seen.push(`named: ${[...body().querySelectorAll('a')].map((a) => `${a.textContent} → ${a.getAttribute('href')}`).join(', ')}`)
  await sleep(1800)

  await say('⌘K links what is selected')
  await act(select)('plan')
  await press('⌘K', () => keyHere('k', { metaKey: true }))
  await sleep(500)
  await typeIn($('.rich-link input'), 'northwind.test/kickoff', 45)
  await press('↵', () => $('.rich-link').requestSubmit())
  await sleep(1200)

  seen.push(`sent as Markdown: ${JSON.stringify(markdown())}`)
  await say('It goes out as HTML, with a plain-text part', 2400)
  return seen
}
