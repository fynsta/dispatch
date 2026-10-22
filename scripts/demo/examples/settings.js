// Settings is one window of sections: General and Appearance, then Accounts, Signatures, snippets and templates, Send-as and Feeds with Calendar and People.
// A driver is one async function given window.demo (scripts/demo/helpers.js); what it returns is printed, so it
// returns what it saw at each step, to check the video showed what it says.
async ({ sleep, $, say, press, keydown, keyHere, click }) => {
  const seen = []
  const section = () => $('[role=tab][aria-selected=true]')?.textContent.trim() ?? 'closed'
  const tab = (id) => $(`#settings-${id}`)
  const radio = (text) => [...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === text)
  const look = () => {
    const { theme = 'system', text = 'medium', density = 'comfortable' } = document.documentElement.dataset
    return `${theme}, ${text} text, ${density} rows, rows ${document.querySelector('.row')?.offsetHeight}px high`
  }

  await say('Settings, in one window', 1600)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  seen.push(`⌘, opened: ${section()}`)
  await say('General: mail links and how long Undo has for a send', 2600)
  await click(radio('20 seconds'))
  seen.push(`undo send: ${$('[role=radio][aria-checked=true]').textContent}`)
  await sleep(800)

  await say('↓ goes through the sections')
  await press('↓', () => keyHere('ArrowDown'))
  await press('↓', () => keyHere('ArrowDown'))
  seen.push(`after ↓: ${section()}`)
  await say('Appearance: the theme, light…', 1000)
  await click(radio('Light'))
  seen.push(`theme: ${look()}`)
  await sleep(1400)
  await say('…or dark…', 600)
  await click(radio('Dark'))
  seen.push(`theme: ${look()}`)
  await sleep(1000)
  await say('…the size of text…', 600)
  await click(radio('Large'))
  await sleep(900)
  await say('…and how close the rows are', 600)
  const body = $('.settings-body')
  body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' })
  await sleep(900)
  seen.push(`section scrolls: ${body.scrollHeight > body.clientHeight}, down to ${Math.round(body.scrollTop)} of ${body.scrollHeight - body.clientHeight}px`)
  await click(radio('Compact'))
  seen.push(`then: ${look()}`)
  await sleep(1000)
  await say('It shows at once, behind the window too')
  await press('Esc', () => keydown(document.body, 'Escape'))
  seen.push(`after Esc: ${section()}`)
  await sleep(2400)

  await say('The sheets for accounts, signatures, send-as and feeds are sections now')
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await click(tab('accounts'))
  await sleep(1000)
  await click($('.account-row'))
  seen.push(`accounts: ${$('.settings-body h2')?.textContent}`)
  await sleep(1600)
  await click(tab('writing'))
  seen.push(`then: ${section()}`)
  await sleep(1400)
  await click(tab('views'))
  seen.push(`then: ${section()}`)
  await sleep(1400)

  await say('Back to the theme the system has')
  await click(tab('appearance'))
  await click(radio('System'))
  await click(radio('Medium'))
  await click(radio('Comfortable'))
  seen.push(`back: ${look()}`)
  await sleep(1000)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1500)
  await say('')
  return seen
}
