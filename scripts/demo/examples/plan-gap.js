async ({ sleep, until, $, say, press, keydown, click, typeIn, palette, reveal, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const events = () => [...document.querySelectorAll('.week .event')]
  const titleOf = (event) => event.querySelector('.event-title')?.textContent ?? ''
  const eventNamed = (re) => events().find((e) => re.test(titleOf(e)))
  const shown = () => events().map((e) => `${titleOf(e)} (${e.title.split('\n')[1]})`).join(', ')
  const planGroup = () => [...document.querySelectorAll('.setting-group')].find((g) => g.querySelector('h3')?.textContent === 'Plan')
  const choice = (label) => [...(planGroup()?.querySelectorAll('.stacked') ?? [])].find((row) => row.textContent.startsWith(label))

  const chosen = (label) => choice(label)?.querySelector('[aria-checked="true"]')?.textContent ?? choice(label)?.querySelector('select')?.selectedOptions[0]?.textContent

  async function choose(label, option) {
    const row = await until(`the choice “${label}”`, () => choice(label), 10000)
    const radio = [...row.querySelectorAll('[role="radio"]')].find((r) => option.test(r.textContent))
    if (radio) return click(radio)
    const menu = row.querySelector('select')
    menu.value = String([...menu.options].findIndex((o) => option.test(o.textContent)))
    menu.dispatchEvent(new Event('change', { bubbles: true }))
  }

  async function typed(text, caption, made) {
    await say(caption)
    await press('C', () => key('c'))
    const line = await until('the new event line', () => $('input[aria-label="New event"]'), 10000)
    await typeIn(line, text, 40)
    await sleep(1200)
    await press('↵', () => keydown(line, 'Enter'))
    await until(`what “${text}” makes`, () => eventNamed(made), 10000)
    await sleep(900)
  }

  await press('G C', () => (key('g'), key('c')))
  await until('the calendar', () => $('.calendar'), 10000)

  await palette('Manage calendars')
  await reveal(await until('the plan calendar’s choice', planGroup, 10000))
  seen.push(`gap asked without a plan calendar: ${Boolean(choice('Kept free'))}`)
  await choose('Plan calendar', /Plan$/)
  await say('In Settings, keep some minutes free around every block')
  await choose('Kept free before and after', /^15 minutes$/)
  await until('the gap picked', () => chosen('Kept free before and after') === '15 minutes', 10000)
  await shot('plan-gap')
  await sleep(1600)
  await press('Esc', () => key('Escape'))

  await say('Tomorrow has a lecture until 10:30 and a lunch at 12:30')
  await press('D', () => key('d'))
  await press('→', () => key('ArrowRight'))
  await until('tomorrow', () => eventNamed(/Signals lecture/), 10000)
  seen.push(`before: ${shown()}`)

  await typed('Study signals 90m tomorrow', 'A to-do with a length leaves the gap on both sides', /Study signals/)
  await typed('Call grandma tomorrow', 'So do the quick tasks', /Quick tasks/)
  seen.push(`after: ${shown()}`)
  await say('Fifteen minutes free around each', 2800)
  return seen
}
