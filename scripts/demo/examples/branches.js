// Stills of a conversation that branched, a reply to its first message after others had answered it: the inbox's row,
// the reader by time, as a tree and in lanes, Settings → Appearance with its drawings, and the list with each
// conversation's messages, as Outlook has it.
async ({ sleep, until, $, row, shot, click, keydown }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const radio = (name) => [...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent.trim() === name)
  const setting = async (name) => {
    key(',', { metaKey: true })
    await until('Appearance', () => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Appearance')).catch(() => null)
    await click([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Appearance'))
    await until('the setting', () => radio(name)).catch(() => null)
    await sleep(400)
    await click(radio(name))
    await sleep(500)
  }
  const close = async () => {
    key('Escape')
    await sleep(700)
  }
  const reading = async () => {
    await click(row(/Offsite plans/))
    await until('the messages', () => document.querySelectorAll('.conversation .reader-message').length >= 6).catch(() => null)
    key('o')
    await sleep(1200)
  }

  await sleep(1000)
  seen.push(`row: ${row(/Offsite plans/)?.textContent}`)
  await shot('row')
  await reading()
  seen.push(`by time: ${[...document.querySelectorAll('.in-reply-to')].map((l) => l.textContent).join(' | ')}`)
  await shot('by-time')
  await setting('By time')
  await shot('settings')
  await click(radio('As a tree'))
  await sleep(400)
  await close()
  await sleep(800)
  seen.push(`tree: ${[...document.querySelectorAll('.conversation .reader-message')].map((m) => `${m.style.getPropertyValue('--depth') || 0}:${m.querySelector('strong')?.textContent}`).join(' ')}`)
  await shot('tree')
  await setting('In lanes')
  await close()
  await sleep(800)
  seen.push(`lanes: ${[...document.querySelectorAll('.conversation .reader-message')].map((m) => `${m.dataset.lane}:${m.querySelector('strong')?.textContent}`).join(' ')}`)
  await shot('lanes')
  await setting('With their messages')
  await close()
  key('u')
  await sleep(1500)
  seen.push(`opened out: ${[...document.querySelectorAll('.row-message')].map((m) => m.textContent).join(' | ')}`)
  await shot('messages')
  return seen
}
