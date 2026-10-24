// Reply all copies everyone else once: none of the account's own addresses, nor someone who is in To and Cc both.
async ({ sleep, say, press, keydown, click, row, field }) => {
  const seen = []
  await say('Sent to you, your alias and Sales, with Jonas and Mara in it twice', 2800)
  await click(row(/Messestand/))
  await sleep(1400)
  await say('A replies to all…')
  await press('A', () => keydown(document.body, 'a'))
  await sleep(1200)
  seen.push(`To: ${field('To')?.value}`, `Cc: ${field('Cc')?.value}`)
  await say('…copying Jonas and Mara once, and none of your own addresses', 3200)
  await say('')
  return seen
}
