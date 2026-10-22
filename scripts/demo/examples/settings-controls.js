// Every section of Settings with something in it (a snippet, a saved search, a send-as address, AI and dictation with
// a provider, an account opened), and what each field, checkbox and button measures, to see that they look alike: one
// line per kind of control and look, so a section that differs shows as a line of its own. With SHOTS, a still of each.
async ({ sleep, $, keydown, say, shot }) => {
  const seen = []
  const tab = async (id) => {
    $(`#settings-${id}`).click()
    await sleep(700)
  }
  const press = async (re) => {
    const b = [...document.querySelectorAll('.settings-body button')].find((b) => re.test(b.textContent))
    b?.click()
    await sleep(600)
    return Boolean(b)
  }
  const measure = (id) => {
    const looks = new Map()
    for (const el of document.querySelectorAll('.settings-body input, .settings-body textarea, .settings-body select, .settings-body button')) {
      const s = getComputedStyle(el)
      if (el.type === 'hidden' || s.display === 'none' || !el.offsetParent) continue
      const kind = el.tagName === 'BUTTON' ? `button.${[...el.classList].join('.') || '-'}${el.role ? `[${el.role}]` : ''}` : `${el.tagName.toLowerCase()}[${el.type || ''}]${el.role ? `[${el.role}]` : ''}`
      const look = el.type === 'checkbox' || el.type === 'radio'
        ? `${Math.round(el.offsetWidth)}×${Math.round(el.offsetHeight)} accent ${s.accentColor} appearance ${s.appearance}`
        : `h${Math.round(el.offsetHeight)} pad ${s.padding} border ${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor} radius ${s.borderRadius} bg ${s.backgroundColor} font ${s.fontSize}/${s.fontWeight}`
      const key = `${kind}: ${look}`
      looks.set(key, (looks.get(key) ?? 0) + 1)
    }
    for (const [k, n] of looks) seen.push(`${id} ${n}× ${k}`)
  }

  keydown(document.body, ',', { metaKey: true })
  await sleep(800)
  await say('Every field, button and checkbox in Settings alike', 2000)
  for (const id of ['notifications', 'appearance', 'calendars', 'tasks', 'views']) {
    await tab(id)
    measure(id)
    await shot(`c-${id}`)
  }
  for (const id of ['general', 'shortcuts', 'server', 'advanced']) {
    await tab(id)
    measure(id)
    await shot(`c-${id}`)
    if (id === 'shortcuts') await say('Fields 36px high, as buttons and choices are', 2400)
    else await sleep(900)
  }
  await tab('accounts')
  $('.account-row').click()
  await sleep(800)
  measure('account')
  await shot('c-account')
  await sleep(900)
  await say('A snippet’s name is a field like the others', 1400)
  await tab('writing')
  await press(/Add snippet/)
  measure('writing')
  $('.settings-body').scrollTop = 9999
  await sleep(300)
  await shot('c-writing')
  await sleep(1400)
  await tab('identities')
  await press(/Add/)
  measure('identities')
  await shot('c-identities')
  await sleep(1200)
  await tab('searches')
  await press(/Add search/)
  await say('Checkboxes in the accent, as the switches are', 1800)
  measure('searches')
  await shot('c-searches')
  await sleep(1400)
  await tab('ai')
  $('.settings-body input[role=switch]').click()
  await sleep(800)
  ;[...document.querySelectorAll('.settings-body [role=radio]')].find((r) => r.textContent === 'Anthropic')?.click()
  await sleep(800)
  measure('ai')
  await shot('c-ai')
  await sleep(1600)
  await tab('writing')
  ;[...document.querySelectorAll('.settings-body [role=radio]')].find((r) => /speech provider/.test(r.textContent))?.click()
  await sleep(800)
  ;[...document.querySelectorAll('.dictation-settings [role=radio]')].find((r) => r.textContent === 'OpenAI')?.click()
  await sleep(800)
  measure('dictation')
  $('.dictation-settings')?.scrollIntoView()
  await sleep(300)
  await shot('c-dictation')
  await sleep(1800)
  await say('')
  return seen
}
