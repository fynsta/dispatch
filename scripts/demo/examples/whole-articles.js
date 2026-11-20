// A feed's items show the whole article from their pages where the feed sends less; a feed's right-click keeps it to
// what it sends, and back. The seed's feed is served on this Mac by feeds.mjs, its item's page holding the whole review.
async ({ sleep, until, say, click, pointAt }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const row = (subject) => [...document.querySelectorAll('.list .list-row')].find((r) => r.querySelector('.subject')?.textContent.startsWith(subject))
  const words = () => document.querySelector('.reader iframe')?.contentDocument?.body.innerText.trim() ?? ''
  const open = async (subject) => {
    if (!row(subject)) await click(feedRow('Six Colors'))
    await until('the row', () => row(subject), 5000).catch(() => null)
    if (!row(subject)) throw new Error(`No row ${subject}: ${[...document.querySelectorAll('.list .list-row .subject')].map((s) => s.textContent).join(' | ')} / ${seen.join(' / ')}`)
    await click(row(subject))
    await until('the article', () => words(), 10000).catch(() => null)
    await sleep(800)
  }
  const menu = async (name, item) => {
    const target = feedRow(name)
    await pointAt(target)
    const box = target.getBoundingClientRect()
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 40, clientY: box.top + box.height / 2 }))
    await sleep(900)
    const choice = [...document.querySelectorAll('.context-menu [role="menuitem"]')].find((b) => b.textContent === item)
    seen.push(`menu: ${[...document.querySelectorAll('.context-menu [role="menuitem"]')].map((b) => b.textContent).join(' | ')}`)
    if (!choice) throw new Error(`No ${item} in the menu: ${seen.join(' / ')}`)
    await click(choice)
    await sleep(1200)
  }

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('Six Colors'), 10000).catch(() => null)
  await click(feedRow('Six Colors'))
  await say('The feed sends a line; the whole review shows', 1200)
  await open('Hands on with the new iPad')
  seen.push(`whole: ${words().length} characters, ${words().includes('balcony') ? 'with' : 'without'} the review's middle`)
  await sleep(1500)

  await say('A feed’s right-click keeps it to what it sends', 1200)
  await menu('Six Colors', 'Show only what the feed sends')
  await open('Hands on with the new iPad')
  seen.push(`feed's own: ${words()}`)
  await sleep(1800)

  await say('and shows whole articles again', 1200)
  await menu('Six Colors', 'Show whole articles')
  await open('Hands on with the new iPad')
  seen.push(`whole again: ${words().includes('balcony')}`)
  await sleep(1200)
  await say('', 600)
  return seen
}
