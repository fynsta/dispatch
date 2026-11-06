// Right-click menus on things: a conversation in the list (what the keys do, with their keys), an attachment and a link
// in a message, and a folder; empty space has none.
async ({ sleep, $, say, press, keydown, click, pointAt, row }) => {
  const seen = []
  const items = () => [...document.querySelectorAll('.context-menu button')].map((b) => `${b.firstChild.textContent}${b.querySelector('kbd') ? ` [${b.querySelector('kbd').textContent}]` : ''}`)
  const item = (label) => [...document.querySelectorAll('.context-menu button')].find((b) => b.firstChild.textContent === label)
  /** Right-clicks `el`, with the pointer on it. */
  async function rightClick(el) {
    await pointAt(el)
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }))
    await sleep(1400)
  }

  await say('Right-click menus', 1800)
  await say('A conversation: what the keys do, with its key beside it', 600)
  await rightClick(row(/Team offsite/))
  seen.push(`conversation menu: ${items().join(' | ')}`)
  await sleep(1400)
  await say('Star it from the menu')
  await click(item('Star'))
  seen.push(`menu after: ${$('.context-menu') ? 'open' : 'closed'}`)
  seen.push(`starred: ${[...document.querySelectorAll('.list-row')].filter((r) => r.querySelector('.starred, [data-starred]')).length}`)

  await say('Empty space has no menu', 600)
  await rightClick($('.list'))
  seen.push(`menu on empty space: ${$('.context-menu') ? 'open' : 'none'}`)

  await say('Several picked: it acts on all of them')
  keydown(document.body, 'x')
  keydown(document.body, 'j', { shiftKey: true })
  await sleep(600)
  await rightClick(document.querySelector('.list-row[data-checked]'))
  seen.push(`menu on picked: ${items().join(' | ')}`)
  await sleep(1200)
  keydown($('.context-menu'), 'Escape')
  keydown(document.body, 'Escape')
  await sleep(500)

  await say('An attachment and a link in a message')
  await click(row(/Northwind kickoff/))
  await sleep(1200)
  await rightClick($('.reader .file-card'))
  seen.push(`attachment menu: ${items().join(' | ')}`)
  await sleep(1000)
  keydown($('.context-menu'), 'Escape')
  await sleep(400)
  await rightClick($('.plain a'))
  seen.push(`link menu: ${items().join(' | ')}`)
  await sleep(1000)
  keydown($('.context-menu'), 'Escape')
  await sleep(500)
  await say('Right-clicking the message text shows none')
  await rightClick($('.plain'))
  seen.push(`menu on text: ${$('.context-menu') ? 'open' : 'none'}`)
  await sleep(800)
  return seen
}
