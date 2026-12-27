async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const frame = () => [...document.querySelectorAll('iframe.mail')].at(-1)
  const text = () => frame()?.contentDocument?.body?.textContent.replace(/\s+/g, ' ').trim() ?? ''
  const back = () => press('Esc', () => keydown(document.body, 'Escape'))

  await say('Reading mail as Gmail shows it', 1800)
  await click(row(/Catching up/))
  await sleep(1500)
  seen.push(`reply shows: "${text()}"`)
  await say('Lena’s reply quotes the whole conversation above it…', 2000)
  await say('…so the quote hides behind •••', 1800)
  const buttonTop = () => $('.trimmed').getBoundingClientRect().top
  const topBefore = buttonTop()
  await click($('.trimmed'))
  await sleep(1200)
  seen.push(`after •••: quote shown ${text().includes('shall we have lunch')}, button moved ${buttonTop() - topBefore}px`)
  await say('A click shows it below the button, another hides it', 1400)
  await click($('.trimmed'))
  await sleep(1000)
  seen.push(`after ••• again: quote shown ${text().includes('shall we have lunch')}`)
  await back()
  await sleep(800)

  seen.push(`GitHub's row: "${row(/Run failed/)?.querySelector('.row-action')?.textContent.trim()}"`)
  await say('The list shows it too, at the end of the row, as Gmail does', 2400)
  await click(row(/Run failed/))
  await sleep(1500)
  seen.push(`GitHub: link "${$('.item-link')?.textContent.trim()}" to ${$('.item-link')?.getAttribute('href')}`)
  await say('GitHub names the page its mail is about, as Gmail’s buttons show', 2400)
  await say('It opens in the browser, with ⇧O too, and only on the sender’s own site', 2400)
  await back()
  await sleep(800)

  await click(row(/The week in mail/))
  await sleep(2000)
  const doc = frame()?.contentDocument
  seen.push(`newsletter: zoom ${doc?.body.style.zoom || 1}, ${doc?.documentElement.scrollWidth} wide in ${doc?.documentElement.clientWidth}`)
  await say('A newsletter laid out 1200 pixels wide shrinks to fit, rather than scrolling sideways', 2800)
  return seen
}
