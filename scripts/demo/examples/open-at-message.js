// With conversations listed with their messages and the reader beside the list, a click on one of the messages of the
// conversation being read goes to it in the reader, opened and scrolled to.
async ({ sleep, until, say, click, row }) => {
  const seen = []
  const listed = (who) => [...document.querySelectorAll('.row-message')].filter((m) => m.textContent.startsWith(who))
  const messages = () => [...document.querySelectorAll('.conversation .reader-message')]
  const state = () =>
    messages()
      .map((m) => `${m.querySelector('strong')?.textContent}${m.hasAttribute('data-focused') ? '*' : ''}${m.querySelector('.meta') ? ' open' : ''}`)
      .join(' | ')
  const inSight = () => {
    const focused = document.querySelector('.conversation [data-focused]')
    const scroller = document.querySelector('.reader')?.parentElement
    if (!focused || !scroller) return 'none'
    const top = focused.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    return `${focused.querySelector('strong')?.textContent} at ${Math.round(top)}px`
  }

  await until('the Offsite plans row', () => row(/Offsite plans/), 15000).catch(() => null)
  await sleep(800)
  await say('Conversations listed with their messages')
  await click(row(/Offsite plans/))
  await until('the messages', () => messages().length >= 6, 15000).catch(() => null)
  await sleep(1200)
  seen.push(`opened: ${state()}`)

  await say('A click on an earlier message goes to it, open')
  await click(listed('Anna').at(-1))
  await sleep(1500)
  seen.push(`Anna's first: ${state()}; in sight: ${inSight()}`)

  await click(listed('me').at(-1))
  await sleep(1500)
  seen.push(`mine: ${state()}; in sight: ${inSight()}`)

  await click(listed('Jonas').at(0))
  await sleep(1500)
  seen.push(`Jonas's last: ${state()}; in sight: ${inSight()}`)
  await sleep(800)
  return seen
}
