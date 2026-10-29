// An item whose page is slow to come, as Techmeme's are: it opens at once with what the feed sent, and the whole article
// takes its place once the page has come. The seed's page answers seven seconds late (feeds.mjs `slow`).
async ({ sleep, $, say, click }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('.sidebar-feeds .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const text = () => $('iframe.mail')?.contentDocument?.body?.textContent.trim().replace(/\s+/g, ' ') ?? ''
  await click([...document.querySelectorAll('.section-rail-item')].find((b) => b.querySelector('.section-rail-label')?.textContent === 'Feeds'))
  for (let i = 0; i < 40 && !feedRow('Slow News'); i++) await sleep(250)
  await click(feedRow('Slow News'))
  for (let i = 0; i < 40 && !$('.list .list-row'); i++) await sleep(250)
  await click($('.list .list-row'))
  const opened = Date.now()
  for (let i = 0; i < 40 && !text(); i++) await sleep(100)
  seen.push(`shown after ${((Date.now() - opened) / 1000).toFixed(1)} s of page time: “${text().slice(0, 80)}”`)
  await say('It opens at once with what the feed sent, while the page is fetched', 3000)
  for (let i = 0; i < 120 && !text().includes('whole article'); i++) await sleep(250)
  seen.push(`then: “${text().slice(0, 80)}”`)
  await say('The whole article takes its place once it has come', 3000)
  return seen
}
