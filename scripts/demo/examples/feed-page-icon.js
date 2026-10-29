// The icon of the page an item opens, beside its link in the reader.
async ({ sleep, say, click, pointAt }) => {
  const feed = () => [...document.querySelectorAll('.sidebar-feeds .item')].find((el) => el.querySelector('.name')?.textContent === 'A Blog')
  for (let i = 0; i < 40 && !feed(); i++) await sleep(250)
  await click(feed())
  for (let i = 0; i < 40 && !document.querySelector('.list .list-row'); i++) await sleep(250)
  await click(document.querySelector('.list .list-row'))
  for (let i = 0; i < 40 && !document.querySelector('.item-link .page-icon')?.naturalWidth; i++) await sleep(250)
  const link = document.querySelector('.item-link')
  const seen = [`link: ${link?.textContent.trim()}`, `page icon loaded: ${Boolean(link?.querySelector('img')?.naturalWidth)}`]
  await pointAt(link)
  await say('The page’s icon appears beside its link', 3000)
  await pointAt(null)
  return seen
}
