// Popular-site lookalikes, private hosting boundaries, and a legitimate declared company service.
async ({ sleep, until, $, say, press, keydown, click, row }) => {
  const seen = []
  const note = () => $('.caution')?.innerText.replace(/\s+/g, ' ').trim() ?? 'no warning'
  const show = async (subject, expected) => {
    await until('the expected mail', () => row(subject), 15000)
    await click(row(subject))
    await until('the message', () => $('.reader-message'), 15000)
    await sleep(500)
    const actual = note()
    if (expected ? !actual.includes(expected) : actual !== 'no warning') throw new Error(`Unexpected warning: ${actual}`)
    seen.push({ subject: subject.source, warning: actual })
  }
  const back = async () => {
    await say('')
    await press('Esc', () => keydown(document.body, 'Escape'))
    await until('the GitHub alert', () => row(/GitHub account alert/), 15000)
  }

  await show(/^.*GitHub account alert/, 'glthub.com, which looks like github.com')
  await say('A GitHub lookalike, even without previous correspondence', 3000)
  const link = $('.reader-message iframe')?.contentDocument?.querySelector('a')
  if (!link) throw new Error('Expected the message’s link')
  await click(link)
  await until('the link question', () => $('.link-ask'), 15000)
  seen.push({ linkPrompt: $('.link-ask').innerText.replace(/\s+/g, ' ').trim() })
  await say('Opening its link shows the destination and warning', 2800)
  await press('Esc', () => keydown($('.link-ask'), 'Escape'))
  await back()

  await show(/Hosted account alert/, 'github.com.login.blogspot.com, which belongs to login.blogspot.com')
  await say('A familiar name in front of a shared hosting address still warns', 3400)
  await back()

  await show(/Fwd: Please check this/, 'The message forwarded here was sent from wikipedla.org')
  await say('A friend’s forwarded message gets the same check', 3000)
  await back()

  await show(/Your Stripe receipt/, null)
  await say('Stripe’s sourced official domain gets no identity warning', 3000)
  await back()

  await show(/Repository activity/, null)
  await say('Mail from the actual site has no lookalike warning', 2600)
  return seen
}
