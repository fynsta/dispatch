// Comfortable and compact rows, then mail opening to the right of the list, with the list kept beside it.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row }) => {
  const seen = []
  const radio = (text) => [...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === text)
  const rows = () => {
    const all = [...document.querySelectorAll('.list-row')]
    return `${all.length} rows, ${all[0]?.offsetHeight}px high`
  }
  const layout = () => {
    const list = $('.listed')
    const reader = $('.reader')
    return `list ${list ? `${list.offsetWidth}px wide, ${list.querySelectorAll('.list-row').length} rows` : 'in place'}, reader ${reader ? `showing “${$('.reader h1, .reader h2')?.textContent}”` : 'closed'}`
  }
  const settings = () => keydown(document.body, ',', { metaKey: true })

  await say('Comfortable rows', 2000)
  seen.push(`comfortable: ${rows()}`)
  await press('⌘,', settings)
  await sleep(500)
  await click($('#settings-appearance'))
  await sleep(500)
  await say('Compact rows are much closer now')
  await click(radio('Compact'))
  await sleep(600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  seen.push(`compact: ${rows()}`)
  await say('Compact: about half as many again on the screen', 2600)
  await press('⌘,', settings)
  await sleep(500)
  await click($('#settings-appearance'))
  await sleep(300)
  await click(radio('Comfortable'))
  await sleep(400)
  await say('Mail can open to the right of the list')
  const body = $('.settings-body')
  body?.scrollTo({ top: body.scrollHeight, behavior: 'smooth' })
  await sleep(700)
  await click(radio('To the right of the list'))
  await sleep(600)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(500)
  seen.push(`reading pane on: ${layout()}`)
  await say('The list keeps a column of its own', 2000)
  await press('↵', () => keydown(document.body, 'Enter'))
  await sleep(1200)
  seen.push(`after ↵: ${layout()}`)
  await say('↵ opens the selected conversation beside it', 2000)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(1000)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(1000)
  seen.push(`after J J: ${layout()}`)
  await say('J and K read the next and previous ones', 1800)
  const rowAt = document.querySelectorAll('.listed .list-row')[5]
  await say('A click reads another')
  await click(rowAt)
  await sleep(1200)
  seen.push(`after click: ${layout()}`)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)
  seen.push(`after Esc: ${layout()}`)
  await say('Esc goes back to the list', 1800)

  await say('Compact, beside the reader: two lines a row')
  await press('⌘,', settings)
  await sleep(400)
  await click($('#settings-appearance'))
  await sleep(300)
  await click(radio('Compact'))
  await sleep(400)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await press('↵', () => keydown(document.body, 'Enter'))
  await sleep(1200)
  seen.push(`compact beside: ${layout()}, ${rows()}`)
  await sleep(1500)
  await say('')
  return seen
}
