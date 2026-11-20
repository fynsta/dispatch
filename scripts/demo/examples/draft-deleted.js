// A draft deleted from its conversation leaves Drafts' count and the conversation's Draft mark at once.
async ({ sleep, until, say, click, press, keydown, button, row }) => {
  const seen = []
  const drafts = () => [...document.querySelectorAll('.sidebar button')].find((b) => b.querySelector('.name')?.textContent === 'Drafts')
  const count = () => Number(drafts()?.querySelector('.count')?.textContent ?? 0)
  const marked = () => Boolean(row(/Lunch on Thursday/)?.querySelector('.draft-tag'))
  const state = () => `Drafts ${count()}, Draft mark ${marked()}`

  await until('the draft', () => marked() || count() >= 1)
  seen.push(`at first: ${state()}`)
  await say('A reply begun in Drafts marks its conversation', 2400)
  await click(row(/Lunch on Thursday/))
  await sleep(1500)
  await click(button(/Delete draft/))
  const from = Date.now()
  await sleep(100)
  seen.push(`just after Delete draft: ${state()}`)
  await say('Deleted: Drafts counts it gone at once', 2000)
  await press('U', () => keydown(document.body, 'u'))
  await sleep(300)
  seen.push(`back in the list, ${((Date.now() - from) / 1000).toFixed(1)} s on: ${state()}`)
  await say('and the conversation is no longer marked', 2600)
  await sleep(2000)
  seen.push(`a while later: ${state()}`)
  return seen
}
