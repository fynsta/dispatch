// AI about mail: ⌘J while reading summarizes the conversation and answers questions about it, ⌘J from the list asks all
// the mail, answering from what its searches find, and ? in search turns words into a search. The provider is a stand-in
// for Anthropic (scripts/demo/ai-stub.mjs) answering with the seed's replies.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row }) => {
  const seen = []
  const until = async (done, ms = 20000) => {
    for (const end = Date.now() + ms; !done() && Date.now() < end; ) await sleep(100)
  }
  const answers = () => [...document.querySelectorAll('.ai-answer')].map((a) => a.textContent.trim())
  const busy = (selector) => Boolean($(`${selector}[aria-busy]`))

  await say('Summaries, Ask your mail, and search as you’d say it', 2000)
  await click(row(/Kitchen renovation/))
  await sleep(1500)
  await say('⌘J while reading: what the conversation is about')
  await press('⌘J', () => keydown(document.body, 'j', { metaKey: true }))
  await until(() => $('.ai-exchange') && !busy('.ai-exchange'))
  seen.push(`summary: ${answers()[0]}`)
  await sleep(2600)
  await say('Then ask about it')
  await typeIn($('.ai-panel input'), 'which tiles did we pick?', 45)
  await press('↵', () => keyHere('Enter'))
  await until(() => document.querySelectorAll('.ai-exchange').length === 2 && !busy('.ai-exchange'))
  seen.push(`answer: ${answers()[1]}`)
  await sleep(2200)
  await press('Esc', () => keyHere('Escape'))
  await sleep(500)
  await say('The summary is kept: ⌘J again shows it at once')
  await press('⌘J', () => keydown(document.body, 'j', { metaKey: true }))
  await sleep(300)
  seen.push(`again, at once: ${answers()[0]?.slice(0, 40) ?? 'nothing'}`)
  await sleep(2800)
  await press('Esc', () => keyHere('Escape'))
  await press('U', () => keydown(document.body, 'u'))
  await sleep(800)

  await say('⌘J from the list asks all your mail')
  await press('⌘J', () => keydown(document.body, 'j', { metaKey: true }))
  await sleep(400)
  await typeIn($('.ask-mail input'), 'when does my lease end?', 45)
  await press('↵', () => keyHere('Enter'))
  await until(() => $('.ask-answer') && !busy('.ask-answer'))
  seen.push(`searched for: ${[...document.querySelectorAll('.ask-mail code')].map((c) => c.textContent).join('')}`)
  seen.push(`ask: ${$('.ask-answer')?.textContent}`)
  seen.push(`read: ${[...document.querySelectorAll('.ask-source')].map((s) => s.textContent).join(' | ')}`)
  await say('It searched in English and German, and answers from what it found', 3000)
  await say('Each [1] opens the message it comes from')
  await click($('.ask-answer .cite'))
  await until(() => $('.reader h1'))
  await sleep(600)
  seen.push(`opened: ${$('.reader h1')?.textContent}`)
  await sleep(2400)
  await press('U', () => keydown(document.body, 'u'))
  await sleep(700)
  // Opening it searched for what found it; Esc closes that search.
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(500)

  await say('In search, ? and words become a search')
  await press('/', () => keydown(document.body, '/'))
  await sleep(400)
  await typeIn($('form.search input'), '? the power company’s invoice with the PDF', 40)
  await press('↵', () => $('form.search').requestSubmit())
  await say('It knows whom you have mail with, tries a few searches, and keeps the one that finds it')
  await until(() => $('form.search input')?.value.startsWith('from:'))
  await sleep(1500)
  seen.push(`search: ${$('form.search input')?.value} → ${[...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')}`)
  await say('…which you can see, and change', 2400)
  await say('')
  return seen
}
