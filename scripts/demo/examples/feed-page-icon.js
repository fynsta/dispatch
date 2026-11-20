// The icon of the page an item opens, beside its link in the reader.
async ({ sleep, until, say, click, pointAt }) => {
  const feed = () => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((el) => el.querySelector('.name')?.textContent === 'A Blog')
  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feed(), 10000).catch(() => null)
  await click(feed())
  await until('the list', () => document.querySelector('.list .list-row'), 10000).catch(() => null)
  await click(document.querySelector('.list .list-row'))
  await until('the page icon', () => document.querySelector('.item-link .page-icon')?.naturalWidth, 10000).catch(() => null)
  const link = document.querySelector('.item-link')
  const seen = [`link: ${link?.textContent.trim()}`, `page icon loaded: ${Boolean(link?.querySelector('img')?.naturalWidth)}`]
  await pointAt(link)
  await say('The page’s icon appears beside its link', 3000)
  await pointAt(null)
  return seen
}
