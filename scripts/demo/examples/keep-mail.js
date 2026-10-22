// Settings → Advanced sets how long the copy keeps the text and HTML of mail.
async ({ sleep, say, press, keydown, click }) => {
  const seen = []
  const radios = () => [...document.querySelectorAll('[role=radiogroup] [role=radio]')].filter((r) => /months|years|All/.test(r.textContent))
  const picked = () => radios().find((r) => r.getAttribute('aria-checked') === 'true')?.textContent
  const pick = (name) => radios().find((r) => r.textContent === name)

  await say('Settings → Advanced', 1500)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(700)
  await click(document.querySelector('#settings-advanced'))
  await sleep(700)
  seen.push(`options: ${radios().map((r) => r.textContent)}`)
  seen.push(`to begin with: ${picked()}`)
  await say('Text and HTML are kept for 12 months to begin with', 1800)
  await say('Two years…')
  await click(pick('2 years'))
  await sleep(700)
  seen.push(`now: ${picked()}`)
  await say('…or all of it')
  await click(pick('All'))
  await sleep(700)
  seen.push(`now: ${picked()}`)
  await say('Shorter lets go of what is older at once')
  await click(pick('3 months'))
  await sleep(1200)
  seen.push(`now: ${picked()}`)
  return seen
}
