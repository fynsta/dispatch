// An item read in All feeds: its feed's name and icon above it show that feed.
async ({ sleep, until, $, say, press, click, pointAt }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent.trim())
  const heading = () => $('header h1')?.firstChild?.textContent

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('All feeds'), 10000).catch(() => null)
  await click(feedRow('All feeds'))
  await until('the items', () => subjects().length >= 3, 10000).catch(() => null)
  seen.push(`All feeds: ${subjects().join(' | ')}`)
  await say('An item read in All feeds', 1400)

  await press('↵', () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await until('the sender', () => $('.reader .reader-who .person-name'), 10000).catch(() => null)
  const name = $('.reader .reader-who .person-name')
  seen.push(`reading "${$('.reader h1')?.textContent.trim()}", sender ${name?.textContent} titled "${name?.title}"`)
  await say('Its feed’s name shows that feed')
  await pointAt(name)
  await sleep(900)
  await click(name)
  await until('the reader to close', () => !$('.reader'), 10000).catch(() => null)
  await sleep(600)
  seen.push(`after the click: ${heading()}; reader ${$('.reader') ? 'open' : 'closed'}; ${subjects().join(' | ')}`)
  await say('Every post of it, to read on', 1800)
  return seen
}
