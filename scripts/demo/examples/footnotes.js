// Footnotes in a feed's item, as Substack's feeds carry them: small raised numbers in the text, the notes at the end each
// beside its number and ending in ↩; a click on a number goes to its note, and ↩ back. Then the menu of the item's title, a link to its page.
async ({ sleep, until, $, say, click, pointAt }) => {
  const seen = []
  const feedRow = (name) => [...document.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const doc = () => $('iframe.mail')?.contentDocument
  const scroller = () => {
    let el = $('iframe.mail')
    while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement
    return el ?? document.scrollingElement
  }
  const flashed = () => [...doc().querySelectorAll('.dispatch-arrived')].map((e) => e.id || e.className).join(', ')

  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the feed', () => feedRow('Silver Bulletin'), 10000).catch(() => null)
  await click(feedRow('Silver Bulletin'))
  await until('the list', () => $('.list .list-row'), 10000).catch(() => null)
  await click($('.list .list-row'))
  await until('the footnote', () => doc()?.getElementById('footnote-anchor-1'), 10000).catch(() => null)
  await sleep(800)
  const mark = doc().getElementById('footnote-anchor-1')
  const style = doc().defaultView.getComputedStyle(mark)
  seen.push(`mark 1: "${mark.textContent}", ${style.fontSize}, radius ${style.borderRadius}, background ${style.backgroundColor}`)
  await say('Footnotes show as small numbers in the text', 2200)

  await say('A click goes to the note')
  const before = scroller().scrollTop
  await click(mark)
  await sleep(1400)
  seen.push(`after clicking 1: scrolled ${before} → ${scroller().scrollTop}, flashed ${flashed()}`)
  await say('', 900)

  await say('↩ goes back to where it was read')
  const back = doc().querySelector('#footnote-1 ~ .footnote-content .dispatch-back')
  await click(back)
  await sleep(1400)
  seen.push(`after clicking back: scrolled to ${scroller().scrollTop}, flashed ${flashed()}`)
  await say('', 900)

  await say('A right-click on the title opens, opens behind Dispatch, or copies its link')
  const title = $('.title-link')
  await pointAt(title)
  const r = title.getBoundingClientRect()
  title.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.top + r.height / 2 }))
  await sleep(2400)
  seen.push(`title menu: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent).join(' | ')}`)
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await pointAt(null)
  await say('', 600)
  return seen
}
