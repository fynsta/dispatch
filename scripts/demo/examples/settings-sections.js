async ({ sleep, $, keydown, shot }) => {
  const seen = []
  keydown(document.body, ',', { metaKey: true })
  await sleep(600)
  for (const tab of document.querySelectorAll('.settings-nav [role=tab]')) {
    tab.click()
    await sleep(700)
    const id = tab.id.replace('settings-', '')
    seen.push(`${id}: ${$('.settings-body h2')?.textContent}`)
    await shot(`settings-${id}`)
  }
  $('#settings-accounts').click()
  await sleep(600)
  $('.account-row')?.click()
  await sleep(900)
  seen.push(`account: ${$('.settings-body h2')?.textContent}`)
  await shot('settings-account')
  return seen
}
