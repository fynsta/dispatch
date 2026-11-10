// An item read in All feeds: its feed's name and icon above it show that feed.
async ({ sleep, $, say, press, click, pointAt }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent.trim())
  const heading = () => $('header h1')?.firstChild?.textContent

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  for (let i = 0; i < 40 && !feedRow('All feeds'); i++) await sleep(250)
  await click(feedRow('All feeds'))
  for (let i = 0; i < 40 && subjects().length < 3; i++) await sleep(250)
  seen.push(`All feeds: ${subjects().join(' | ')}`)
  await say('An item read in All feeds', 1400)

  await press('↵', () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  for (let i = 0; i < 40 && !$('.reader .reader-who .person-name'); i++) await sleep(250)
  const name = $('.reader .reader-who .person-name')
  seen.push(`reading "${$('.reader h1')?.textContent.trim()}", sender ${name?.textContent} titled "${name?.title}"`)
  await say('Its feed’s name shows that feed')
  await pointAt(name)
  await sleep(900)
  await click(name)
  for (let i = 0; i < 40 && $('.reader'); i++) await sleep(250)
  await sleep(600)
  seen.push(`after the click: ${heading()}; reader ${$('.reader') ? 'open' : 'closed'}; ${subjects().join(' | ')}`)
  await say('Every post of it, to read on', 1800)
  return seen
}
