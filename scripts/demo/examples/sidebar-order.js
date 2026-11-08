// Things in the sidebars are dragged into another order among those beside them: Mail's accounts, the list scrolling
// while one is held near its edge; Calendar's calendars, apart from Mail's order; and Tasks' lists.
async ({ sleep, $, say, press, keydown, pointAt }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const go = (k) => press(`G ${k.toUpperCase()}`, () => (key('g'), key(k)))
  const list = () => $('.sidebar-list')
  const heads = () => [...document.querySelectorAll('.sidebar-account:not(.sidebar-together) > .account-head .name')].map((n) => n.textContent)
  const rowNamed = (name) => [...document.querySelectorAll('.sidebar .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const carried = new DataTransfer()
  const fire = (el, type, [x, y] = []) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: carried, clientX: x, clientY: y }))
  const middleOf = (el) => {
    const r = el.getBoundingClientRect()
    return [r.left + r.width / 2, r.top + r.height / 2]
  }
  /** Holds what is dragged at `at` for `ms`, as Chromium repeats dragover there while the pointer rests. */
  async function hold(at, ms) {
    for (let t = 0; t < ms; t += 50) {
      fire(document.elementFromPoint(...at) ?? list(), 'dragover', at)
      await sleep(50)
    }
  }
  /** Drags `from` onto the upper half of `to`, which puts it before `to`. */
  async function dragBefore(from, to) {
    await pointAt(from)
    fire(from, 'dragstart', middleOf(from))
    await pointAt(to)
    const r = to.getBoundingClientRect()
    const at = [r.left + r.width / 2, r.top + 4]
    await hold(at, 900)
    seen.push(`over ${to.textContent.trim().slice(0, 30)}: ${to.className}`)
    fire(to, 'drop', at)
    fire(from, 'dragend')
    await sleep(900)
  }

  await say('Six accounts: more than the sidebar has room for', 2200)
  seen.push(`accounts: ${heads().join(', ')}`)
  list().scrollTop = list().scrollHeight
  await sleep(800)

  await say('Drag the last account to the top: near the edge, the sidebar scrolls')
  const last = [...document.querySelectorAll('.sidebar-account:not(.sidebar-together) > .account-head')].at(-1)
  await pointAt(last)
  fire(last, 'dragstart', middleOf(last))
  const box = list().getBoundingClientRect()
  const edge = [box.left + box.width / 2, box.top + 10]
  await pointAt(document.elementFromPoint(...edge))
  const before = list().scrollTop
  await hold(edge, 3000)
  seen.push(`scrolled from ${Math.round(before)} to ${Math.round(list().scrollTop)}`)
  const first = document.querySelectorAll('.sidebar-account:not(.sidebar-together)')[0]
  const top = [box.left + box.width / 2, first.getBoundingClientRect().top + 4]
  await hold(top, 1200)
  seen.push(`over the first account: ${first.className}`)
  fire(first, 'drop', top)
  fire(last, 'dragend')
  await sleep(1200)
  seen.push(`accounts now: ${heads().join(', ')}`)

  await say('Calendar keeps an order of its own')
  await go('c')
  await sleep(1500)
  await dragBefore(rowNamed('Sport'), rowNamed('Work'))
  seen.push(`calendars: ${[...document.querySelectorAll('.sidebar .item .sidebar-check:not(.sidebar-check-round)')].map((c) => c.closest('.item').querySelector('.name').textContent).join(', ')}`)

  await say('So do task lists, here and in Tasks')
  await dragBefore(rowNamed('Groceries'), rowNamed('Errands'))
  await go('k')
  await sleep(1500)
  seen.push(`Tasks' lists: ${[...document.querySelectorAll('.sidebar-account .item .name')].map((n) => n.textContent).join(', ')}`)
  await go('m')
  await sleep(1200)
  seen.push(`Mail's accounts still: ${heads().join(', ')}`)
  await pointAt(null)
  await sleep(600)
  return seen
}
