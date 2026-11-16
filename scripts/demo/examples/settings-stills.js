// Takes a still of each section of Settings, with AI turned on, into SHOTS:
//
//   SHOTS=demos/settings HEIGHT=1300 scripts/demo/run.sh scripts/demo/examples/settings-stills.js
async ({ sleep, $, keydown, shot }) => {
  const $$ = (sel) => [...document.querySelectorAll(sel)]
  const seen = []
  keydown(document.body, ',', { metaKey: true })
  await sleep(800)
  $('#settings-ai').click()
  await sleep(400)
  if (!$('.settings-body [role=switch]').checked) $('.settings-body [role=switch]').click()
  await sleep(600)
  $$('.settings-body [role=tab]').find((tab) => tab.textContent === 'Anthropic')?.click()
  await sleep(600)
  for (const tab of $$('.settings-sections [role=tab]')) {
    tab.click()
    $('.settings-body').scrollTop = 0
    await sleep(700)
    seen.push(`${tab.id}: ${[...document.querySelectorAll('.settings-page h2, .settings-page h3')].map((h) => h.textContent.trim()).join(' / ')}`)
    await shot(tab.id)
    const body = $('.settings-body')
    if (body.scrollHeight > body.clientHeight + 40) {
      body.scrollTop = body.scrollHeight
      await sleep(300)
      await shot(`${tab.id}-end`)
    }
  }
  return seen
}
