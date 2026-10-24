// Settings → Notifications, with VIPs and one being added, and someone's menu, which doesn't say whom it is for.
async ({ sleep, $, keydown, shot, row }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  row(/Board deck/).click()
  await sleep(1200)
  key('.')
  await sleep(700)
  seen.push(`menu: ${[...document.querySelectorAll('.context-menu [role=menuitem]')].map((b) => b.textContent).join(' | ')}`)
  await shot('person-menu')
  keydown($('.context-menu'), 'Escape')
  await sleep(400)
  seen.push(`menu after Esc: ${$('.context-menu') ? 'open' : 'closed'}`)
  key(',', { metaKey: true })
  await sleep(800)
  $('#settings-notifications').click()
  await sleep(700)
  await shot('notifications')
  const body = $('.settings-body')
  const add = [...document.querySelectorAll('.settings-card-add')].find((b) => /Add a VIP/.test(b.textContent))
  add.click()
  await sleep(300)
  add.scrollIntoView?.({ block: 'center' })
  body.scrollTop = 260
  await sleep(500)
  await shot('notifications-adding')
  body.scrollTop = body.scrollHeight
  await sleep(500)
  await shot('notifications-end')
  seen.push(`VIPs: ${[...document.querySelectorAll('.vip-row .feed-about')].map((n) => n.textContent).join(', ')}`)
  return seen
}
