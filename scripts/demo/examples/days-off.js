async ({ sleep, until, $, press, keydown, click, typeIn, button, servers, reveal, shot }) => {
  const seen = []
  const mac = /Mac/.test(navigator.platform)
  const section = (id) => click($(`#settings-${id}`))
  const rows = () => [...document.querySelectorAll('.booking-day-off')]
  const listed = () => rows().map((row) => `${[...row.querySelectorAll('.date-picker-value')].map((day) => day.textContent).join(' – ')}${row.querySelector('input').checked ? ', yearly' : ''}`).join('; ')
  const choose = async (named) => {
    const option = await until(`the option ${named}`, () => [...document.querySelectorAll('[role="radio"], option')].find((o) => named.test(o.textContent)), 10000)
    if (option.matches('[role="radio"]')) return click(option)
    const menu = option.closest('select')
    menu.value = option.value
    menu.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const still = async (id, name) => {
    await section(id)
    await until('the days off', () => rows().length, 10000)
    await reveal(rows().at(-1).nextElementSibling)
    await sleep(900)
    seen.push(`${name}: ${listed()}`)
    await shot(name)
  }

  await press(mac ? '⌘,' : 'Ctrl+,', () => keydown(document.body, ',', mac ? { metaKey: true } : { ctrlKey: true }))
  await until('Settings', () => $('#settings-server'), 10000)
  await section('server')
  await until('the server’s fields', () => document.querySelectorAll('.server-settings input').length > 1, 10000)
  const [address, token] = document.querySelectorAll('.server-settings input')
  await typeIn(address, servers.dispatch.url, 10)
  await typeIn(token, servers.dispatch.token, 10)
  await click(button(/Link this (Mac|computer)/))
  await until('the booking settings', () => $('#settings-booking'))

  await section('calendars')
  await choose(/Plan$/)
  await until('the days without moving', () => rows().length, 10000)
  await click(rows()[0].querySelector('input'))
  await until('a yearly range', () => rows()[0].querySelector('input').checked, 10000)

  await section('booking')
  await click(await until('Add days off', () => button(/Add days off/), 10000))
  await until('the day off', () => rows().length === 1, 10000)
  await click(rows()[0].querySelector('input'))
  await until('a yearly day off', () => rows()[0].querySelector('input').checked, 10000)

  await still('calendars', 'moving-en')
  await still('booking', 'booking-en')
  await section('general')
  await choose(/^Deutsch$/)
  await until('German', () => /Allgemein/.test($('#settings-general').textContent), 10000)
  await still('calendars', 'moving-de')
  await still('booking', 'booking-de')
  return seen
}
