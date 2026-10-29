// Comfortable and compact rows, mail opening to the right of the list and below it, and the panels sized at their edges.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, click, drag }) => {
  const seen = []
  const radio = (text) => [...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === text)
  const edge = (what) => $(`[role=separator][aria-label="Resize the ${what}"]`)
  const width = (selector) => $(selector)?.offsetWidth
  const rows = () => {
    const all = [...document.querySelectorAll('.list .list-row')]
    return `${all.length} rows, ${all[0]?.offsetHeight}px high, ${document.querySelectorAll('.list .list-row .avatar').length} pictures`
  }
  const layout = () => {
    const list = $('.listed')
    const reader = $('.reader h1')
    return `${$('.beside').className}: list ${list ? `${list.offsetWidth}×${list.offsetHeight}` : 'in place'}, reader ${reader ? `“${reader.textContent}”` : 'closed'}`
  }
  const appearance = async (choice) => {
    await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
    await sleep(400)
    await click($('#settings-appearance'))
    const body = $('.settings-body')
    body?.scrollTo({ top: body.scrollHeight })
    await sleep(300)
    await click(radio(choice))
    await sleep(400)
    await press('Esc', () => keydown(document.body, 'Escape'))
    await sleep(400)
  }

  await say('Comfortable rows: a picture, then the subject under the name', 2600)
  seen.push(`comfortable: ${rows()}`)
  await say('Compact rows: one line each')
  await appearance('Compact')
  seen.push(`compact: ${rows()}`)
  await sleep(1800)
  await appearance('Comfortable')

  await say('The sidebar is sized at its edge')
  await drag(edge('sidebar'), 90)
  seen.push(`sidebar dragged: ${width('.sidebar')}px`)
  await sleep(600)
  await drag(edge('sidebar'), -60)
  seen.push(`sidebar dragged back: ${width('.sidebar')}px`)
  await sleep(600)

  await say('Mail to the right of the list')
  await appearance('To the right of the list')
  await press('↵', () => keydown(document.body, 'Enter'))
  await sleep(1200)
  seen.push(`right: ${layout()}`)
  await say('Drag the edge to give the list more room')
  await drag(edge('list'), 120)
  seen.push(`list dragged: ${layout()}`)
  await sleep(1000)

  await say('Or mail below the list')
  await appearance('Below the list')
  await sleep(800)
  seen.push(`below: ${layout()}`)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(1000)
  await say('Drag the edge up or down')
  await drag(edge('list'), 0, 120)
  seen.push(`list height dragged: ${layout()}`)
  await sleep(1200)
  await say('The person panel is sized at its edge too')
  await drag(edge('person panel'), -80)
  seen.push(`person panel: ${width('aside.person')}px`)
  await sleep(800)
  await say('A double-click gives it its standard size again')
  const listEdge = edge('list')
  await click(listEdge)
  listEdge.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  await sleep(1000)
  seen.push(`after double-click: ${layout()}`)
  await say('')
  return seen
}
