// AI made easier to find and to set up: ⌘K → Take the AI tour, which goes on as each key is pressed, and Settings → AI,
// with Enable AI features at its top, the providers as tabs over their own key and models, a model named by its family
// with suggestions as it is typed, and what this month has cost, by model. The provider is a stand-in for Anthropic
// (scripts/demo/ai-stub.mjs), which lists Opus, Sonnet and Haiku 5.5.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, pointAt }) => {
  const seen = []
  const card = () => $('.tour-card h3')?.textContent
  const next = () => click($('.tour-card button.primary'))
  const byText = (selector, text) => [...document.querySelectorAll(selector)].find((el) => el.textContent.includes(text))

  await say('AI is easier to find: ⌘K → Tour: AI', 2200)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await typeIn($('.palette input'), 'tour', 70)
  await sleep(600)
  seen.push(`palette: ${[...document.querySelectorAll('.palette-item')].map((o) => o.textContent).join(' | ')}`)
  await click(byText('.palette-item', 'Tour: AI'))
  await until('the tour card', () => card()).catch(() => null)
  seen.push(`tour: ${card()} — ${$('.tour-card p')?.textContent}`)
  await sleep(2600)
  await next()
  seen.push(`tour: ${card()}`)
  await sleep(1400)
  await press('O', () => keydown(document.body, 'o'))
  await until('Sum it up', () => card() === 'Sum it up').catch(() => null)
  seen.push(`tour, opened: ${card()}`)
  await sleep(1400)
  await press('⌘J', () => keydown(document.body, 'j', { metaKey: true }))
  await until('Ask about it', () => card() === 'Ask about it').catch(() => null)
  await until('the summary', () => $('.ai-exchange') && !$('.ai-exchange[aria-busy]')).catch(() => null)
  seen.push(`tour, summed up: ${card()} — ${$('.ai-answer')?.textContent}`)
  await sleep(2400)
  for (let i = 0; i < 3; i++) {
    await next()
    seen.push(`tour: ${card()}`)
    await sleep(1800)
  }
  await click(byText('.tour-card button', 'AI settings'))
  await until('the AI settings', () => $('.ai-enable')).catch(() => null)
  seen.push(`settings: ${$('.settings-body h2')?.textContent}, tour gone: ${!$('.tour')}`)
  await sleep(600)

  await say('Enable AI features: one larger switch, at the top')
  await pointAt($('.ai-enable input'), 1600)
  await say('Each provider is a tab, with its own key and models')
  await click(byText('.ai-tabs [role=tab]', 'OpenAI'))
  await sleep(900)
  seen.push(`OpenAI tab: ${$('.ai-provider').textContent.slice(0, 80)}`)
  await click(byText('.ai-tabs [role=tab]', 'Anthropic'))
  await until('the Anthropic key', () => $('.ai-provider code')).catch(() => null)
  await sleep(900)
  seen.push(`Anthropic tab: key ${$('.ai-provider code')?.textContent}, model ${$('[role=combobox]').value}`)

  await say('A model by its family: Opus is always the newest Opus')
  await pointAt(byText('.ai-provider .hint', 'Now '), 2200)
  seen.push(`hint: ${byText('.ai-provider .hint', 'Now ')?.textContent}`)
  await say('Suggestions as you type, from what the provider lists')
  const quick = [...document.querySelectorAll('.ai-provider [role=combobox]')][1]
  quick.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(900)
  await click(quick)
  quick.select()
  await typeIn(quick, 'son', 120)
  await sleep(900)
  seen.push(`suggested for “son”: ${[...document.querySelectorAll('.model-options [role=option]')].map((o) => o.textContent).join(' | ')}`)
  await press('↓', () => keyHere('ArrowDown'))
  await press('↵', () => keyHere('Enter'))
  await sleep(900)
  seen.push(`quick model: ${quick.value}; ${byText('.ai-provider .stacked', 'Quick model')?.querySelector('.hint')?.textContent}`)
  await say('▾ lists them all')
  await click(byText('.ai-provider .stacked', 'Quick model').querySelector('.icon'))
  await sleep(1800)
  seen.push(`all: ${document.querySelectorAll('.model-options [role=option]').length} options`)
  await press('Esc', () => keyHere('Escape'))
  await sleep(400)

  await say('This month: what it has cost, by model')
  const usage = $('.ai-usage')
  usage.scrollIntoView({ block: 'center', behavior: 'smooth' })
  await sleep(900)
  await pointAt($('.ai-usage-total strong'), 2600)
  seen.push(`this month: ${[...usage.children].map((c) => c.textContent).join(' | ')}`)
  await say('', 300)
  return seen
}
