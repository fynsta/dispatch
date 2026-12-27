async ({ sleep, until, say, click, button, shot }) => {
  const seen = []
  const feedRow = () => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === 'Field Notes')
  const row = () => [...document.querySelectorAll('.list .list-row')].find((r) => r.querySelector('.subject')?.textContent.startsWith('Walking the river'))
  const words = () => document.querySelector('.reader iframe')?.contentDocument?.body.innerText.trim() ?? ''
  const failed = () => [...document.querySelectorAll('.reader .strip')].find((s) => s.textContent.includes('Couldn’t load the article.'))

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await click(await until('the feed', feedRow))
  await say('A feed that sends only titles, its site down', 1200)
  await click(await until('the item', row))
  await until('the failure', failed)
  seen.push(`failed: ${failed().textContent}`)
  await shot('article-failed')
  await say('The reader says so', 1800)

  await say('Try again, once the site is back', 1000)
  let tries = 0
  while (!words()) {
    await click(button(/Try again/))
    tries++
    await until('an answer', () => failed() || words())
    await sleep(500)
  }
  seen.push(`loaded after ${tries} tries: ${words().length} characters, failure ${Boolean(failed())}`)
  await say('', 1800)
  return seen
}
