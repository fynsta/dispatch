// An item whose page is slow to come, as Techmeme's are: it opens at once with what the feed sent, and the whole article
// takes its place once the page has come. The seed's page answers seven seconds late (feeds.mjs `slow`).
async ({ sleep, until, $, say, click }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const text = () => $('iframe.mail')?.contentDocument?.body?.textContent.trim().replace(/\s+/g, ' ') ?? ''
  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('Slow News'), 10000).catch(() => null)
  await click(feedRow('Slow News'))
  await until('the list', () => $('.list .list-row'), 10000).catch(() => null)
  await click($('.list .list-row'))
  const opened = Date.now()
  await until('the item', () => text(), 4000).catch(() => null)
  seen.push(`shown after ${((Date.now() - opened) / 1000).toFixed(1)} s of page time: “${text().slice(0, 80)}”`)
  await say('It opens at once with what the feed sent, while the page is fetched', 3000)
  await until('the whole article', () => text().includes('whole article'), 30000).catch(() => null)
  seen.push(`then: “${text().slice(0, 80)}”`)
  await say('The whole article takes its place once it has come', 3000)
  return seen
}
