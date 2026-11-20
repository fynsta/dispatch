// A fake tax refund in ELSTER's name, from a university's account abroad: the note above it says so, and says so too
// when Jan's grandmother, whom he writes to, forwards it to ask whether it is real. Its button asks before it opens,
// showing the site it really goes to; so does a link whose text is the Sparkasse's address and goes elsewhere.
async ({ sleep, until, $, say, press, keydown, click, pointAt, row, shot }) => {
  const seen = []
  const note = () => $('.caution')?.innerText.replace(/\s+/g, ' ').trim() ?? 'no note'
  const inMail = (selector) => $('.reader-message iframe')?.contentDocument?.querySelector(selector)
  const status = () => $('.link-tip')?.innerText.trim() ?? 'none'
  const asked = () => $('.link-ask')?.innerText.replace(/\s+/g, ' ').trim() ?? 'not asked'
  const back = async () => {
    await press('Esc', () => keydown(document.body, 'Escape'))
    await until('the list', () => row(/Team offsite/), 5000).catch(() => null)
  }
  await until('the inbox', () => row(/Fwd: Ihre Erstattung/) && row(/Team offsite/), 10000).catch(() => null)

  await say('A refund “from ELSTER”, sent from a university in Guatemala', 2400)
  await click(row(/^(?![\s\S]*Fwd)[\s\S]*Ihre Erstattung 2025/))
  await until('the message', () => inMail('a'), 10000).catch(() => null)
  seen.push(`direct: ${note()}`)
  await say('The note above it says whom it claims and where it came from', 2800)
  await pointAt(inMail('a'), 400)
  seen.push(`hovering the button: ${status()}`)
  await shot('link-tip')
  await say('Pointing at the button shows where it really goes, beside the pointer', 2600)
  await click(inMail('a'))
  seen.push(`clicked: ${asked()}`)
  await shot('link-ask')
  await say('A click asks first, with the site large and the reasons below', 3200)
  await say('↵ or Esc doesn’t open it', 1600)
  await press('↵', () => $('.link-ask .primary').click())
  seen.push(`after ↵: ${asked()}`)
  await pointAt(null)
  await back()

  await say('Oma forwards it to ask if it’s real', 2000)
  await click(row(/Fwd: Ihre Erstattung/))
  await until('the message', () => inMail('a'), 10000).catch(() => null)
  seen.push(`forwarded: ${note()}`)
  await say('Jan writes to her, but the message she forwarded still gets the note', 3000)
  await click($('.caution-dismiss'))
  seen.push(`dismissing: ${$('.confirm-alarm')?.innerText.replace(/\s+/g, ' ').trim() ?? 'not asked'}`)
  await shot('dismiss')
  await say('Dismiss asks: for this message, or for all of her mail', 3000)
  await click([...document.querySelectorAll('.confirm-alarm button')].find((b) => /Always trust/.test(b.textContent)))
  await sleep(800)
  seen.push(`trusting her: ${note()}`)
  await say('Trusting Oma still warns about what she forwards', 3000)
  await back()

  await say('A link that shows the Sparkasse’s address…', 2000)
  await click(row(/S-pushTAN/))
  await until('the message', () => inMail('a'), 10000).catch(() => null)
  seen.push(`sparkasse: ${note()}`)
  await say('…but goes somewhere else', 2400)
  await click(inMail('a'))
  seen.push(`clicked: ${asked()}`)
  await sleep(1800)
  await press('Esc', () => keydown($('.link-ask'), 'Escape'))
  seen.push(`after Esc: ${asked()}`)
  await back()

  await click(row(/Team offsite/))
  await sleep(1200)
  seen.push(`ordinary mail: ${note()}`)
  await say('Ordinary mail has none, and its links open as before', 2200)
  return seen
}
