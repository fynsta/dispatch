// What four feeds' items show: Substack's pictures, whose addresses have commas in them; a Daring Fireball linked post,
// whose page has too little to read to be its article, so the post shows as the feed sent it, below a card that leads
// to the page it is about; a web address that a Bite Code note gives as text, a link; and a Techmeme item, whose
// headline's article is the page it is about. The seed's feeds are served on this Mac by feeds.mjs; Substack's pictures
// come from its own servers.
async ({ sleep, until, $, say, click, pointAt }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const doc = () => $('iframe.mail')?.contentDocument
  /** Opens the one item of the feed called `name`, once its frame has `ready`. */
  async function open(name, ready) {
    await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
    await until('the feed', () => feedRow(name), 10000).catch(() => null)
    await click(feedRow(name))
    await until('the list', () => $('.list .list-row'), 10000).catch(() => null)
    await click($('.list .list-row'))
    await until('the item', () => doc() && ready(doc()), 15000).catch(() => null)
    await sleep(600)
  }

  await open('Ahead of AI', (d) => d.images.length && [...d.images].every((img) => img.complete))
  const pictures = [...doc().images]
  seen.push(`Substack: ${pictures.map((img) => `${img.naturalWidth}×${img.naturalHeight} from ${img.currentSrc.slice(0, 60)}`).join('; ')}`)
  pictures[0].scrollIntoView({ block: 'center' })
  await say('Substack’s pictures show', 2600)

  await open('Daring Fireball', (d) => d.body?.textContent.includes('Easter egg'))
  seen.push(`Daring Fireball: “${doc().body.textContent.trim().replace(/\s+/g, ' ').slice(0, 160)}”; menu shown: ${/The Talk Show|Colophon/.test(doc().body.textContent)}`)
  await say('A Daring Fireball linked post shows as the feed sent it, without the site around it', 3200)
  const card = $('.linked-page')
  seen.push(`card: ${card ? `“${card.textContent}” to ${card.href}, ${Math.round(card.getBoundingClientRect().width)} wide beside a post ${Math.round($('.reader .reader-page').getBoundingClientRect().width)} wide` : 'missing'}`)
  await pointAt(card)
  await say('The page it is about is a card above it, and ⇧O opens it too', 3000)
  await pointAt(null)

  await open('Bite Code!', (d) => d.body?.textContent.includes('Samsung'))
  const link = doc().querySelector('a[href*="reddit.com"]')
  seen.push(`Bite Code: link ${link ? `to ${link.href}` : 'missing'}`)
  await pointAt(link)
  await say('A web address in a post is a link', 2600)
  await pointAt(null)

  await open('Techmeme', (d) => d.body?.textContent.includes('Dessa'))
  const story = $('.linked-page')
  seen.push(`Techmeme: card ${story ? `“${story.textContent}” to ${story.href}` : 'missing'}; title to ${$('.reader h1 .title-link')?.href}`)
  await pointAt(story)
  await say('A Techmeme item leads to the article its headline is about', 3000)
  await pointAt(null)
  return seen
}
