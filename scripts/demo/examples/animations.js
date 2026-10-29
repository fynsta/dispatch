// Menus and lists that open move: a right-click menu grows out of the pointer and fades when closed, the picked item
// still lit; an address's suggestions drop out of the field.
async ({ sleep, $, say, press, keydown, typeIn, click, pointAt, row, field }) => {
  const seen = []
  const item = (label) => [...document.querySelectorAll('.context-menu button')].find((b) => b.firstChild.textContent === label)
  const motion = (el) => el && `${getComputedStyle(el).animationName} from ${getComputedStyle(el).transformOrigin}`
  async function rightClick(el, at) {
    await pointAt(el)
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: at ?? r.top + r.height / 2 }))
    await sleep(80)
    seen.push(`menu opens: ${motion($('.context-menu:not(.leaving)'))}`)
    await sleep(1200)
  }

  await say('A menu grows out of the pointer', 600)
  await rightClick(row(/Team offsite/))
  await say('and fades once something is picked', 600)
  let ghost = 'gone at once'
  const watch = new MutationObserver(() => {
    const el = $('.context-menu.leaving')
    if (el) ghost = `${getComputedStyle(el).animationName}, lit: ${el.querySelector('.picked')?.firstChild.textContent}`
  })
  watch.observe(document.body, { childList: true })
  await click(item('Star'))
  watch.disconnect()
  seen.push(`closing: ${ghost}`)
  await sleep(600)
  seen.push(`after: ${document.querySelectorAll('.context-menu').length} menus left`)

  await say('Near the window’s foot, it grows upward', 600)
  await rightClick([...document.querySelectorAll('.list-row')].at(-1), innerHeight - 30)
  await press('Esc', () => keydown($('.context-menu'), 'Escape'))
  await sleep(800)

  await say('Suggestions drop out of the field', 600)
  await press('C', () => keydown(document.body, 'c'))
  await sleep(900)
  await typeIn(field('To'), 'an')
  await sleep(150)
  seen.push(`suggestions: ${motion($('.suggestions'))}`)
  await sleep(1400)
  return seen
}
