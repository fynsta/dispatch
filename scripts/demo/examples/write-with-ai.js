// Write with AI: ⌘J in the composer writes a reply from a line of instruction, rewrites what is written, and ⌘Z puts it
// back. The provider is a stand-in for Anthropic (scripts/demo/ai-stub.mjs) answering with the seed's replies.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, button, row, field, top }) => {
  const seen = []
  const bar = () => $('.write-bar')
  const line = () => bar()?.querySelector('input')
  const own = () => ($('.composer .rich-text')?.value ?? '').split('\n\n-- \n')[0].replace(/\n/g, ' ⏎ ')
  const until = async (done, ms = 20000) => {
    for (const end = Date.now() + ms; !done() && Date.now() < end; ) await sleep(100)
  }
  const send = () => keyHere('Enter', { metaKey: true })

  await say('Write with AI, with your own key', 1800)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(400)
  await click($('#settings-ai'))
  const picked = [...document.querySelectorAll('.ai-settings [role=radio][aria-checked=true]')].map((r) => r.textContent)
  seen.push(`Settings → AI: ${picked}, key ${$('.ai-key code')?.textContent}, model ${$('.ai-settings input[list]')?.value}`)
  await say('Settings → AI: the provider, your key, the model, and how you write', 3400)
  await press('Esc', () => keyHere('Escape'))
  seen.push(`after Esc: ${$('[role=dialog][aria-label=Settings]') ? 'Settings open' : 'Settings closed'}`)

  await say('Replying to Lena')
  await click(row(/Team offsite/))
  await sleep(1400)
  await press('R', () => keydown(document.body, 'r'))
  await sleep(900)
  await say('⌘J asks AI to write it')
  await press('⌘J', () => keyHere('j', { metaKey: true }))
  await sleep(500)
  seen.push(`line asks: ${line()?.placeholder ?? 'no line'}`)
  await typeIn(line(), 'second week, but I can only do Tue to Thu', 45)
  await press('↵', () => keyHere('Enter'))
  await say('It writes into the draft as it comes, above the signature')
  await until(() => !bar())
  seen.push(`reply: ${own()}`)
  await sleep(1600)

  await say('⌘J again rewrites what is written')
  await press('⌘J', () => keyHere('j', { metaKey: true }))
  await sleep(900)
  seen.push(`line asks: ${line()?.placeholder ?? 'no line'}`)
  await click(button(/^Shorter$/))
  await until(() => !bar())
  seen.push(`shorter: ${own()}`)
  await sleep(1600)
  await say('⌘Z puts back what was there')
  await press('⌘Z', () => keyHere('z', { metaKey: true }))
  seen.push(`after ⌘Z: ${own()}`)
  await sleep(1800)
  await say('Nothing goes until you send it')
  await press('⌘↵', send)
  seen.push(`after ⌘↵: ${$('.composer') ? 'composer open' : 'composer closed'}`)
  await sleep(6500)

  await say('A new message, from a line in German')
  await press('C', () => keydown(document.body, 'c'))
  await sleep(500)
  await typeIn(field('To'), 'anna@test.local')
  await typeIn(field('Subject'), 'Mittagessen?')
  top()
  await press('⌘J', () => keyHere('j', { metaKey: true }))
  await sleep(500)
  seen.push(`line asks: ${line()?.placeholder ?? 'no line'}`)
  await typeIn(line(), 'frag Anna, ob sie Donnerstag Zeit für Mittagessen hat', 40)
  await press('↵', () => keyHere('Enter'))
  await until(() => !bar())
  seen.push(`new message: ${own()}`)
  await sleep(1600)
  await press('⌘↵', send)
  // Sending waits five seconds, in which Z takes it back.
  await sleep(6500)
  await say('')
  return seen
}
