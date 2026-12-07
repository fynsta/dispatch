async ({ sleep, until, say, click }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const row = (subject) => [...document.querySelectorAll('.list .list-row')].find((r) => r.querySelector('.subject')?.textContent.startsWith(subject))
  const frame = () => document.querySelector('.reader iframe')?.contentDocument
  const open = async (feed, subject, ready) => {
    await click(feedRow(feed))
    await until('the row', () => row(subject), 5000).catch(() => null)
    await click(row(subject))
    await until('the item', () => ready(frame()), 10000).catch(() => null)
    await sleep(600)
  }

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('Field Notes'), 10000).catch(() => null)
  await say('A podcast’s episode', 1000)
  await open('Shop Talk', 'Ep. 412', (doc) => doc?.querySelector('audio'))
  seen.push(`episode: ${frame()?.body.textContent.trim()} | audio: ${frame()?.querySelector('audio')?.getAttribute('src')}`)
  await say('plays where it is read', 2500)

  await say('A video, as YouTube’s feeds send it', 1000)
  await open('Pocket Bench', 'iPhone Duo Review', (doc) => doc?.querySelector('img')?.complete)
  const thumbnail = frame()?.querySelector('img')
  seen.push(`video: ${frame()?.body.innerText.trim().replace(/\n+/g, ' / ')} | picture: ${thumbnail?.getAttribute('src')} loaded ${thumbnail?.naturalWidth > 0}`)
  await say('shows its picture and description', 2500)

  await say('A picture the feed gives a relative address', 1000)
  await open('Field Notes', 'A map of every tree', (doc) => doc?.querySelector('img')?.complete)
  const map = frame()?.querySelector('img')
  seen.push(`relative: ${map?.getAttribute('src')} loaded ${map?.naturalWidth > 0}`)
  await say('shows, as on the site', 2500)
  await say('', 600)
  return seen
}
