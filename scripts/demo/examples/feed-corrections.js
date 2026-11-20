// A Daring Fireball post put right after it went out: open in the reader, it takes the correction when the feed is
// fetched again, and its ★ permalink, which the feed ends each post with, isn't shown. Then a post quoting a prompt in a
// <pre> with long lines, which wrap rather than shrinking the post to fit them.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, shot }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .sidebar-list .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const doc = () => $('iframe.mail')?.contentDocument
  const says = () => doc()?.body?.textContent.replace(/\s+/g, ' ').trim() ?? ''
  async function open(name, ready) {
    await until('the feed', () => feedRow(name), 10000).catch(() => null)
    await click(feedRow(name))
    await until('the list', () => $('.list .list-row'), 10000).catch(() => null)
    await click($('.list .list-row'))
    await until('the post', () => ready(says()), 15000).catch(() => null)
    await sleep(600)
  }

  const rail = () => [...document.querySelectorAll('.section-rail button')].find((b) => b.textContent.startsWith('Feeds'))
  await until('the rail', () => rail(), 10000).catch(() => null)
  await click(rail())

  await open('Daring Fireball', (text) => text.includes('Jay Peters'))
  seen.push(`as posted: “${says()}”`)
  await say('A post as it went out, with a broken link, and no ★ at its end', 3000)
  await shot('posted')

  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await sleep(400)
  await typeIn($('.palette-input input'), 'refresh', 60)
  await sleep(500)
  await press('↵', () => keyHere('Enter'))
  await until('the correction', () => says().includes('shifty'), 15000).catch(() => null)
  await sleep(600)
  seen.push(`after the feed corrected it: “${says()}”`)
  await say('Its feed puts it right, and the open post shows the correction', 3000)
  await shot('corrected')

  await open('Simon Willison’s Weblog', (text) => text.includes('delightful'))
  const pre = doc().querySelector('pre')
  seen.push(`pre: zoom “${doc().body.style.zoom || 'none'}”, ${Math.round(pre.getBoundingClientRect().width)} wide in a frame ${doc().documentElement.clientWidth} wide, scrolls sideways: ${doc().documentElement.scrollWidth > doc().documentElement.clientWidth}`)
  pre.scrollIntoView({ block: 'center' })
  await say('A long line in a code block wraps, and the text keeps its size', 3000)
  await shot('pre')
  return seen
}
