// Report a bug, from ⌘K or Help: a message to Dispatch's maker with the build and system below the text and the log attached.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, top }) => {
  const seen = []
  const until = async (test) => {
    for (let i = 0; !test() && i < 150; i++) await sleep(100)
    if (!test()) throw new Error('Expected state did not appear')
  }
  const item = (text) => [...document.querySelectorAll('.palette-item')].find((i) => i.innerText.includes(text))

  await until(() => $('.list-row'))
  await say('Something went wrong? ⌘K → Report a bug', 1800)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await until(() => $('.palette-input input'))
  await typeIn($('.palette-input input'), 'report')
  await until(() => item('Report a bug'))
  await click(item('Report a bug'))
  await until(() => $('.composer .file-card'))
  const composer = $('.composer')
  seen.push(`to: ${composer.innerText.match(/\S+@\S+\.\w+/)?.[0]}`)
  seen.push(`attached: ${[...composer.querySelectorAll('.file')].map((f) => f.textContent.trim())}`)
  seen.push(`text: ${JSON.stringify(top().value ?? top().innerText)}`)
  await say('Addressed, with the version, the system and the log attached', 3000)
  await typeIn(top(), 'Archiving a message from the search results jumps back to the inbox.', 34)
  await say('Write what happened, and send', 1800)
  await press('⌘↵', () => keyHere('Enter', { metaKey: true }))
  seen.push(`after ⌘↵: ${$('.composer') ? 'composer open' : 'composer closed'}`)
  await sleep(6500)
  return seen
}
