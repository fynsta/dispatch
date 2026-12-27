async ({ sleep, until, $, say, typeIn, click, button, row, consent, slowDown, pointAt }) => {
  const seen = []
  const sign = () => $('.account-sign')?.getAttribute('aria-label') ?? 'no sign'
  const started = performance.now()
  const at = () => `${((performance.now() - started) / 1000).toFixed(1)} s`
  const reader = () => ($('.reader')?.innerText ?? 'nothing').replace(/\s+/g, ' ').slice(0, 160)

  await sleep(1200)
  await slowDown({ searches: 6000 })
  await say('A new account, on a server slow to search', 1800)
  await typeIn($('.welcome-field input'), 'nora@gmail.com')
  await click($('.welcome-field .go'))
  await until('the service', () => $('.service-head'), 60_000)
  await click(button(/Sign in|Continue|Google/))
  await consent()
  await until('the lunch mail', () => row(/Lunch on Friday/), 60_000)
  seen.push(`listed at ${at()}`)
  await click(await until('the tour', () => button(/Skip tour/)))
  seen.push(`by the account: ${sign()}`)
  await pointAt($('.account-sign'))
  await say('Its mail is still being downloaded', 2500)
  await pointAt(null)
  await click(row(/Lunch on Friday/))
  await sleep(500)
  seen.push(`0.5 s after the click: ${reader()}`)
  const clicked = performance.now()
  await until('the text', () => /fancy lunch/.test($('.reader .mail-frame, .reader .plain')?.innerText ?? $('.reader iframe')?.contentDocument?.body?.innerText ?? ''), 90_000)
  seen.push(`text ${((performance.now() - clicked) / 1000 + 0.5).toFixed(1)} s after the click`)
  await say('A message opens at once all the same', 3000)
  seen.push(`then: ${reader()}`)
  await until('the end of the download', () => !$('.account-sign'), 200_000)
  await say('The sign goes once everything is here', 2000)
  seen.push(`at ${at()}, by the account: ${sign()}`)
  return seen
}
