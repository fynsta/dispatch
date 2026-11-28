async ({ sleep, $, keydown, shot, click, until }) => {
  const $$ = (sel) => [...document.querySelectorAll(sel)]
  const seen = []
  await until('the account marks', () => $$('.sidebar .account-mark').length >= 3 && $('.sidebar .account-mark'))
  seen.push(`sidebar: ${$$('.sidebar .account-mark').length} marks`)
  await shot('sidebar')
  keydown(document.body, ',', { metaKey: true })
  await sleep(800)
  $('#settings-accounts').click()
  await sleep(600)
  await shot('accounts')
  await click($$('.account-row')[1])
  await sleep(600)
  seen.push(`picked: ${$('.account-icons [aria-checked=true]')?.getAttribute('aria-label')}`)
  await click($$('.account-icons [role=radio]').find((b) => b.getAttribute('aria-label') === 'Rocket'))
  await sleep(400)
  seen.push(`now: ${$('.account-icons [aria-checked=true]')?.getAttribute('aria-label')}`)
  await shot('account-settings')
  return seen
}
