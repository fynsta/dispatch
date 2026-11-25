async ({ sleep, until, $, say, click, row }) => {
  const seen = []
  const opened = []
  window.open = (url) => (opened.push(url), null)
  await click(await until('the message’s row', () => row(/Confirm your account/)))
  await until('the warning', () => $('.caution'))
  seen.push({ warning: $('.caution').innerText.replace(/\s+/g, ' ').trim() })
  await say('Mail claiming to be from paypal.com, with nothing to confirm it', 3000)
  const link = await until('the link', () => $('.reader-message iframe')?.contentDocument?.querySelector('a'))
  await click(link)
  const ask = await until('the link question', () => $('.link-ask'))
  seen.push({ buttons: [...ask.querySelectorAll('button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()) })
  await say('Open the site the link names, rather than where it goes', 3200)
  await click([...ask.querySelectorAll('button')].find((b) => b.innerText.startsWith('Open paypal.com')))
  await until('the site to open', () => opened.length)
  seen.push({ opened })
  await say(`Opens ${opened[0]}`, 2400)
  await sleep(300)
  return seen
}
