// A linked post, as Daring Fireball writes them about a page elsewhere: the post shows what it says, with that page to
// read on below its title, rather than that page in its place. The seed's feed is served on this Mac by feeds.mjs.
async ({ sleep, until, say, click, pointAt }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const row = (subject) => [...document.querySelectorAll('.list .list-row')].find((r) => r.querySelector('.subject')?.textContent.startsWith(subject))
  const frame = () => document.querySelector('.reader iframe')?.contentDocument?.body

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('Daring Fireball', () => feedRow('Daring Fireball'), 10000).catch(() => null)
  await say('Daring Fireball', 1000)
  await click(feedRow('Daring Fireball'))
  await until('the linked post', () => row('The Verge'), 5000).catch(() => null)
  await say('A linked post, about a review on The Verge', 1500)
  await click(row('The Verge'))
  await until('the post’s text', () => frame()?.textContent.includes('Patel'), 10000).catch(() => null)
  await sleep(800)
  const link = document.querySelector('.item-link')
  seen.push(`title links to: ${document.querySelector('.title-link')?.getAttribute('href')}`)
  seen.push(`item link: ${link?.textContent} → ${link?.getAttribute('href')}`)
  seen.push(`shows: ${frame()?.textContent.replace(/\s+/g, ' ').trim().slice(0, 160)}`)
  seen.push(`shows the review's own words: ${frame()?.textContent.includes('first iPhone that folds')}`)
  await say('It shows what Gruber wrote, not the review', 3000)
  await pointAt(link)
  await say('The review is a click away', 2500)
  await pointAt(null)
  await say('', 600)
  return seen
}
