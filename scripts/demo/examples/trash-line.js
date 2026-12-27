async ({ sleep, until, $, click, row, shot }) => {
  const seen = []
  const messages = () => [...document.querySelectorAll('.conversation .reader-message')].map((m) => m.innerText.replace(/\s+/g, ' ').trim().slice(0, 80))
  await until('the reply', () => row(/Workshop/), 15000)
  await click(row(/Workshop/))
  await until('the line', () => $('.reader-trashed'), 15000)
  await sleep(1200)
  seen.push($('.reader-trashed').innerText, ...messages())
  await shot('trash-line-hidden')
  await click($('.reader-trashed'))
  await until('all three messages', () => messages().length === 3, 15000)
  await sleep(1200)
  seen.push($('.reader-trashed').innerText, ...messages())
  await shot('trash-line-shown')
  return seen
}
