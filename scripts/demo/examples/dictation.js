// Dictation, ⌘D: a reply said rather than typed, in the conversation's language, Anna's name spelled as she spells it
// though heard as "Ana", a spoken command, "lösch das", and Tidy up. Dictation hears the tone speak() sounds, and the
// seed's `voice.phrases` say what each phrase is heard as.
// Film it with SPEED=1: the audio keeps real time, which the page's faster clock would outrun.
async ({ sleep, $, say, press, keydown, keyHere, click, row, speak, sent }) => {
  const seen = []
  const strip = () => $('.dictation')?.textContent.replace(/\s+/g, ' ').trim() ?? 'no strip'
  // What is written above the signature, read without moving the caret, as top() would.
  const text = () => $('.composer .rich-text').value.split('\n\n--')[0]

  await say('Dictation: say a reply instead of typing it', 2000)
  await click(row(/Workshop/))
  await sleep(900)
  await say('⌘D while reading answers by voice')
  await press('⌘D', () => keydown(document.body, 'd', { metaKey: true }))
  await sleep(800)
  seen.push(`listening: ${strip()}`)
  await say('It listens in the conversation’s language, German here', 1600)
  await say('')
  await speak(1.4)
  seen.push(`heard “Hallo Ana,”, wrote: ${JSON.stringify(text())}`)
  await speak(1.2)
  await say('Words still changing show grey below; only sure ones go in')
  await speak(4.2, 0.4)
  seen.push(`while speaking: ${strip()}`)
  await sleep(1200)
  seen.push(`after three phrases: ${JSON.stringify(text())}`)
  await say('“Lösch das” takes back what was said last')
  await speak(1.8)
  seen.push(`said one more: ${JSON.stringify(text())}`)
  await speak(1)
  seen.push(`after “lösch das”: ${JSON.stringify(text())}`)
  await say('')
  await speak(2.6)
  await sleep(600)
  await say('⌘D again stops')
  await press('⌘D', () => keyHere('d', { metaKey: true }))
  await sleep(1200)
  seen.push(`stopped: ${strip()}`)
  seen.push(`dictated: ${JSON.stringify(text())}`)
  await say('⌘J tidies it up with AI, in your own words', 1200)
  await press('⌘J', () => keyHere('j', { metaKey: true }))
  await sleep(3500)
  seen.push(`tidied: ${JSON.stringify(text())}`)
  await say('Nothing is sent until you send it', 1600)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  await say('')
  await sent()
  seen.push(`composer: ${$('.composer') ? 'open' : 'closed'}`)
  return seen
}
