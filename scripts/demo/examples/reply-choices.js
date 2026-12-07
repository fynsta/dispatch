async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, pointAt, button, row, field, recipients, body, top, sent }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const sections = () => [...document.querySelectorAll('section.reader-message')]
  const composing = () => !!$('.composer')
  const quoted = () => body()?.value ?? ''
  const showQuote = async () => {
    await click(button(/^\s*Quoted message/))
    await until('the quote', () => $('.composer .quoted iframe')?.contentDocument?.body?.textContent, 15000).catch(() => null)
    await sleep(900)
    return $('.composer .quoted iframe').contentDocument.body.textContent.replace(/\s+/g, ' ').trim()
  }
  const subjects = () => [...document.querySelectorAll('.list-row')].map((r) => r.textContent)
  const send = async () => {
    await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
    await sent()
  }

  await say('Replying in a conversation', 1600)
  await click(await until('the Offsite plans row', () => row(/Offsite plans/)))
  await until('the messages', () => document.querySelectorAll('.conversation .reader-message').length === 3, 15000).catch(() => null)
  await sleep(800)

  await say('P goes back to the first message')
  await press('P', () => key('p'))
  await sleep(500)
  await press('P', () => key('p'))
  await sleep(600)
  seen.push(`focused: ${$('[data-focused] strong')?.textContent}`)
  await say('R answers that one, not the newest')
  await press('R', () => key('r'))
  await until('the composer', composing, 15000).catch(() => null)
  await sleep(1200)
  seen.push(`reply to the first: To ${recipients('To')}; quotes "${quoted().match(/> shall we hold[^\n]*/)?.[0]}"`)
  await typeIn(top(), 'Friday suits me.', 45)
  await send()

  await say('Select text in a message…')
  const frame = sections()[1].querySelector('iframe')
  const doc = frame.contentDocument
  const paragraph = [...doc.querySelectorAll('p')].find((p) => p.textContent.includes('They need an answer'))
  await pointAt(frame, 600)
  const range = doc.createRange()
  range.selectNodeContents(paragraph)
  frame.focus()
  doc.getSelection().removeAllRanges()
  doc.getSelection().addRange(range)
  await sleep(1400)
  await say('…and its own Reply quotes only that')
  await click(sections()[1].querySelector('[aria-label="Reply to this message"]'))
  await until('the composer', composing, 15000).catch(() => null)
  await sleep(1400)
  seen.push(`selection reply: To ${recipients('To')}; quote says "${await showQuote()}"`)
  await say('Only the selected lines are quoted', 1800)
  await typeIn(top(), 'I can pay the deposit today.', 45)
  await send()

  await say('⇧F forwards the whole conversation')
  await press('⇧F', () => key('F', { shiftKey: true }))
  await until('the composer', composing, 15000).catch(() => null)
  await sleep(1200)
  const forwardedText = () => $('.composer-forwarded iframe')?.contentDocument?.body?.textContent.replace(/\s+/g, ' ').trim()
  const forwarded = await until('the forwarded conversation', forwardedText, 15000)
  seen.push(`forward: subject ${field('Subject')?.value}; ${(forwarded.match(/From: /g) ?? []).length} messages: ${forwarded.slice(0, 400)}`)
  await typeIn(field('To'), 'lena@test.local')
  await press('↵', () => keydown(field('To'), 'Enter'))
  await say('Every message, oldest first, each under its header', 2400)
  await send()

  await say('Send and mark done')
  await press('R', () => key('r'))
  await until('the composer', composing, 15000).catch(() => null)
  await sleep(900)
  await typeIn(top(), 'Here is the agenda: arrival at ten, the session until lunch.', 40)
  await press('⌘⌥↵', () => keyHere('Enter', { metaKey: true, altKey: true }))
  await sleep(1200)
  seen.push(`after ⌘⌥↵: composer ${composing() ? 'open' : 'closed'}; list: ${subjects().map((s) => (s.includes('Offsite') ? 'Offsite plans' : s.includes('Slides') ? 'Slides for the board' : s)).join(', ')}`)
  await say('It goes, and the conversation leaves the inbox', 2000)
  await sent()
  await until('the agenda sent', () => !/Sending/.test($('.toast')?.textContent ?? ''), 15000).catch(() => null)
  await sleep(1500)
  await say('')
  return seen
}
