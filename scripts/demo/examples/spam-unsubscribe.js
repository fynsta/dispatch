async ({ sleep, until, $, say, press, keydown, click, row }) => {
  const seen = []
  const toast = () => $('.toast')?.textContent.trim() ?? ''

  await until('the inbox', () => row(/Tenkara/) && row(/selected/))
  await click(row(/Tenkara/))
  await until('the newsletter', () => $('.reader .unsubscribe'))
  await sleep(600)
  await say('A newsletter its sender’s domain confirms', 2000)
  await press('!', () => keydown(document.body, '!'))
  await until('the toast', () => /Marked spam/.test(toast()))
  seen.push(`newsletter: ${toast()}`)
  await say('Marking it spam unsubscribes too', 2400)

  await click(row(/selected/))
  await until('the other', () => /Deals Daily/.test($('.reader .reader-who')?.textContent ?? ''))
  await sleep(600)
  await say('Mail no one confirms is only marked spam', 2000)
  await press('!', () => keydown(document.body, '!'))
  await until('the toast', () => /^Marked spam/.test(toast()) && !/unsubscribed/.test(toast()))
  seen.push(`unconfirmed: ${toast()}`)
  await say('Unsubscribing would tell it the address is read', 2600)
  await say('')
  return seen
}
