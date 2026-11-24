async ({ sleep, until, $, shot, click, row, keydown, button }) => {
  const seen = []
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()

  await click(await until('the original row', () => row(/Invitation: Pitch review/)))
  await until('its card', () => $('.invite'))
  await sleep(800)
  keydown(document.body, '#')
  // Until Dovecot has moved it and the Trash's copy has its UID, as when Exchange moves it.
  await sleep(9000)
  await click(await until('the update row', () => row(/Updated invitation/)))
  await until('the mail before', () => $('.invite .told-by .link'), 60_000)
  await sleep(1200)
  seen.push(`update: ${text('.invite')}`)
  await shot('invite-unanswered')

  await click([...document.querySelectorAll('.invite .segmented button')].find((b) => b.textContent === 'Yes'))
  await sleep(3000)
  await click(await until('Done', () => [...document.querySelectorAll('.sidebar a, .sidebar button, .sidebar [role="treeitem"]')].find((e) => e.textContent.trim() === 'Done')))
  await click(await until('the update in Done', () => row(/Updated invitation/), 30_000))
  await until('the answer folded', () => $('.invite-answered'))
  await sleep(800)
  seen.push(`answered: ${text('.invite-respond')}`)
  await shot('invite-answered')

  await click($('.invite .told-by .link'))
  await until('the original open', () => /Changed since|later mail/.test(text('.invite') ?? '') && /Trash/.test(text('.reader-message .tag') ?? ''))
  await sleep(1200)
  seen.push(`original: ${text('.invite')} | tags: ${text('.reader-message .tag')}`)
  await shot('original-in-trash')
  return seen
}
