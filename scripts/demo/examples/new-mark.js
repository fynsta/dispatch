async ({ sleep, until, $, say, click, row, deliver, shot }) => {
  const seen = []
  const messages = () => [...document.querySelectorAll('.reader-message')]
  const marks = () => messages().map((m) => `${m.querySelector('strong')?.textContent}${m.classList.contains('folded') ? ' (folded)' : ''}: ${m.querySelector('.reader-new-tag')?.textContent ?? '–'}`).join(', ')
  const jump = () => $('.reader-arrivals button')
  const scrolled = () => {
    let pane = $('.conversation')
    while (pane && pane.scrollHeight <= pane.clientHeight) pane = pane.parentElement
    return pane ? `scrolled ${Math.round(pane.scrollTop)} of ${pane.scrollHeight - pane.clientHeight}` : 'nothing to scroll'
  }
  const fades = []
  const animate = Element.prototype.animate
  Element.prototype.animate = function (keyframes, ...rest) {
    if (this.matches('.reader-message') && keyframes[0]?.opacity === 0) fades.push(this.querySelector('strong')?.textContent)
    return animate.call(this, keyframes, ...rest)
  }
  const reply = (from, text, after) =>
    deliver({
      to: 'mila@test.local',
      from,
      subject: 'Re: Offsite venue',
      text,
      headers: [`In-Reply-To: <${after}@test.local>`, 'References: <venue-1@test.local> <venue-2@test.local> <venue-3@test.local> <venue-4@test.local>'],
    })

  await click(await until('the conversation', () => row(/Offsite venue/)))
  await until('the marks', () => $('.reader-new-tag'))
  await sleep(1500)
  seen.push(`opened: ${marks()}; ${scrolled()}`)
  await say('The messages that were unread are marked New', 2400)
  await say('')
  await shot('new-mark')

  await say('A reply arrives below what shows', 1800)
  await reply('Lena Vogel <lena@test.local>', 'Yes please, from two o’clock, with the stop in Rüdesheim. I’ll tell the caterer.\n\nLena', 'venue-4')
  await until('the jump', jump)
  await sleep(1200)
  seen.push(`arrived below: “${jump().textContent}”; ${scrolled()}; faded in: ${fades.join(', ') || 'none'}`)
  await say('')
  await shot('new-mark-jump')

  await say('The button goes to it', 1400)
  await click(jump())
  await until('the jump to go', () => !jump())
  await sleep(1500)
  seen.push(`after the jump: ${scrolled()}; ${marks()}`)

  await say('A reply that arrives in view fades in', 1800)
  await reply('Jonas Weber <jonas@test.local>', 'Booked.\n\nJonas', 'venue-4')
  await until('the second reply', () => messages().length === 6)
  await sleep(1500)
  seen.push(`arrived in view: ${jump() ? 'a jump shows' : 'no jump'}; faded in: ${fades.join(', ') || 'none'}; ${marks()}`)
  await say('')
  await shot('new-mark-arrived')
  return seen
}
