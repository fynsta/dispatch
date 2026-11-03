// A window opened at one place keeps that place's sidebar: Feeds in a new window switches to Unread, Starred or a
// folder there, and hiding its sidebar leaves the main window's as it is.
async ({ sleep, $, say, click, rightClick, nextWindow, showWindow }) => {
  const seen = []
  async function until(done, timeout = 15000) {
    for (let waited = 0; !done(); waited += 100) {
      if (waited > timeout) throw new Error(`Waited in vain for ${done}, after ${JSON.stringify(seen)}`)
      await sleep(100)
    }
  }

  await sleep(800)
  await say('Feeds can have a window of their own')
  await rightClick([...document.querySelectorAll('.section-rail button')].find((b) => /Feeds/.test(b.textContent)))
  await click([...document.querySelectorAll('.context-menu [role=menuitem]')].find((i) => /new window/.test(i.textContent)))
  const win = await showWindow(await nextWindow(), { left: innerWidth * 0.16, top: innerHeight * 0.08, width: innerWidth * 0.68, height: innerHeight * 0.84 })
  const doc = win.document
  const subjects = () => [...doc.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(' | ')
  const entry = (name) => [...doc.querySelectorAll('nav[aria-label="Feeds"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  await until(() => entry('Unread') && subjects())
  seen.push(`window: rail ${doc.querySelector('.section-rail') ? 'shown' : 'none'}, sidebar ${doc.querySelector('nav[aria-label="Feeds"]') ? 'shown' : 'none'}; All feeds: ${subjects()}`)
  await say('Its sidebar switches between them', 1800)

  for (const name of ['Unread', 'Starred', 'Tech']) {
    await click(entry(name))
    await sleep(900)
    seen.push(`${name}: ${subjects()}`)
  }

  await say('Hiding it hides it in this window alone')
  await click(doc.querySelector('.sidebar button[aria-label="Hide sidebar"]'))
  await sleep(700)
  seen.push(`hidden: window sidebar ${doc.querySelector('.sidebar') ? 'shown' : 'hidden'}, main window sidebar ${$('.sidebar') ? 'shown' : 'hidden'}`)
  await click(doc.querySelector('header.top button[aria-label^="Show sidebar"]'))
  await sleep(700)
  seen.push(`shown again: window sidebar ${doc.querySelector('.sidebar') ? 'shown' : 'hidden'}`)
  await say('')
  return seen
}
