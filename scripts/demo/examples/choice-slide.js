async ({ sleep, $, keydown, say, click, until }) => {
  const seen = []
  keydown(document.body, ',', { metaKey: true })
  await sleep(800)
  $('#settings-reading').click()
  const option = (text) => until(text, () => [...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent === text))
  const placement = (button) => {
    const p = button.parentElement.querySelector('.choice-pill').getBoundingClientRect()
    const b = button.getBoundingClientRect()
    const group = button.parentElement.getBoundingClientRect()
    return `pill at ${Math.round(p.left - b.left)},${Math.round(p.width - b.width)} from ${button.textContent}; group ${Math.round(group.left)}+${Math.round(group.width)}; ring ${button.matches(':focus-visible')}`
  }
  const archives = await option('Archives it')
  archives.scrollIntoView({ block: 'center' })
  seen.push(placement(await option('Leaves the message in the inbox')))
  await say('Picking the other value slides the highlight over', 1500)
  await click(archives)
  await sleep(600)
  seen.push(placement(archives))
  const keeps = await option('Leaves the message in the inbox')
  await click(keeps)
  await sleep(600)
  seen.push(placement(keeps))
  await click(await option('Oldest first'))
  await sleep(600)
  seen.push(placement(await option('Oldest first')))
  await sleep(800)
  return seen
}
