// A narrower window: the head's buttons it has no room for in a ⋯, the reply's icons in one of their own, the person
// panel's picture beside the name, and a quarter-hour event a line tall.
//
//   WIDTH=860 HEIGHT=700 scripts/demo/run.sh scripts/demo/examples/more-menu.js
async ({ sleep, $, say, press, keydown, click, pointAt, row }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const menu = () => [...document.querySelectorAll('.context-menu:not(.leaving) button')].map((b) => b.textContent)

  await click(row(/Team offsite/))
  await sleep(1200)
  const head = $('header.top')
  seen.push(`head: crowded ${head.dataset.crowded}, ⋯ ${head.hasAttribute('data-more') ? 'shown' : 'hidden'}`)
  await press('I', () => key('i'))
  await sleep(900)
  seen.push(`person head: ${Math.round($('aside.person .person-head')?.getBoundingClientRect().height ?? 0)}px`)
  await pointAt($('aside.person .person-head'))
  await say('The person’s picture stands beside their name', 2200)
  await pointAt(null)
  await press('I', () => key('i'))
  await sleep(700)

  await say('The buttons the head has no room for are in the ⋯', 1600)
  await click($('header.top .top-more'))
  await sleep(700)
  seen.push(`head menu: ${menu().join(' | ')}`)
  await sleep(1600)
  await press('Esc', () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await sleep(600)

  await press('R', () => key('r'))
  await sleep(1500)
  const foot = $('.composer-foot')
  seen.push(`composer foot at ${foot.clientWidth}px: ${foot.querySelectorAll('[data-spilled]').length} icons in the ⋯`)
  // The reply here has room for all its icons; narrowed by hand, as a narrow one would be.
  $('.composer').style.width = '440px'
  await sleep(600)
  seen.push(`composer foot at ${foot.clientWidth}px: ${foot.querySelectorAll('[data-spilled]').length} icons in the ⋯, ${foot.scrollWidth <= foot.clientWidth ? 'one line' : 'overflowing'}`)
  await say('A reply narrowed by hand: the icons it has no room for go into its ⋯', 1800)
  await click($('.composer-foot .composer-more'))
  await sleep(700)
  seen.push(`composer menu: ${menu().join(' | ')}`)
  await sleep(1600)
  await press('Esc', () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await sleep(600)
  // Back out of the reply, which is empty, and to the calendar.
  await press('Esc', () => keydown(document.activeElement, 'Escape'))
  await sleep(800)

  await press('G C', () => (key('g'), key('c')))
  await sleep(1500)
  $('.week-grid').scrollTop = 8 * 64 - 16
  await sleep(400)
  const standup = [...document.querySelectorAll('.event')].find((e) => /Standup/.test(e.textContent))
  seen.push(`standup: "${standup?.textContent}", ${Math.round(standup?.getBoundingClientRect().height ?? 0)}px`)
  await pointAt(standup)
  await say('A quarter-hour event is a line tall, with when it starts', 2600)
  await pointAt(null)
  await sleep(600)
  return seen
}
