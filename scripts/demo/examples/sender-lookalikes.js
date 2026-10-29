// Popular-site lookalikes, private hosting boundaries, and a legitimate declared company service.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const until = async (check) => {
    for (let waited = 0; !check() && waited < 15000; waited += 100) await sleep(100)
    if (!check()) throw new Error('The expected mail did not appear')
  }
  const note = () => $('.caution')?.innerText.replace(/\s+/g, ' ').trim() ?? 'no warning'
  const show = async (subject, expected) => {
    await until(() => row(subject))
    await click(row(subject))
    await until(() => $('.reader-message'))
    await sleep(500)
    const actual = note()
    if (expected ? !actual.includes(expected) : actual !== 'no warning') throw new Error(`Unexpected warning: ${actual}`)
    seen.push({ subject: subject.source, warning: actual })
  }
  const back = async () => {
    await say('')
    await press('Esc', () => keydown(document.body, 'Escape'))
    await until(() => row(/GitHub account alert/))
  }

  await show(/^.*GitHub account alert/, 'glthub.com, which looks like github.com')
  await say('A GitHub lookalike, even without previous correspondence', 3000)
  const link = $('.reader-message iframe')?.contentDocument?.querySelector('a')
  if (!link) throw new Error('Expected the message’s link')
  await click(link)
  await until(() => $('.link-ask'))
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
