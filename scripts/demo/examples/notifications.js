// VIPs and reminders: someone made a VIP from their menu, Settings → Notifications with the VIPs, the preview and when
// events remind unless they say, and an event given a second reminder. Notifications themselves are the system's, which
// a film made offscreen can't show; main.test.js has what they say and do.
async ({ sleep, $, say, press, keydown, click, typeIn, row }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const pick = (select, value) => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const optionNamed = (select, re) => [...select.options].find((o) => re.test(o.textContent)).value
  const menuItem = (re) => [...document.querySelectorAll('.context-menu [role=menuitem]')].find((b) => re.test(b.textContent))
  const reminders = () => [...document.querySelectorAll('.event-reminder select')].map((s) => s.selectedOptions[0].textContent)

  await say('VIPs: the people whose mail always notifies', 2000)
  await click(row(/Board deck/))
  await waitFor(() => $('.profile'))
  await sleep(800)
  await say('. opens what can be done with Lena')
  await press('.', () => key('.'))
  await waitFor(() => menuItem(/a VIP/))
  seen.push(`menu: ${texts('.context-menu [role=menuitem]').join(' | ')}`)
  await sleep(900)
  await click(menuItem(/Make .* a VIP/))
  await sleep(600)
  seen.push(`notice: ${$('.toast, .notice')?.textContent ?? 'none'}`)
  await say('Her mail now notifies even where the rest keeps quiet', 2400)
  await press('Esc', () => key('Escape'))
  await sleep(500)

  await say('Settings → Notifications')
  await press('⌘,', () => key(',', { metaKey: true }))
  await waitFor(() => $('#settings-notifications'))
  $('#settings-notifications').click()
  await waitFor(() => $('.vips'))
  await sleep(900)
  seen.push(`VIPs: ${texts('.vip-row span').join(', ')}`)
  await say('VIPs can be added here too')
  await typeIn($('.vip-add'), 'anna@test.local', 45)
  keydown($('.vip-add'), 'Enter')
  await sleep(700)
  seen.push(`VIPs then: ${texts('.vip-row span').join(', ')}`)
  await say('Mail from VIPs keeps everyone else quiet')
  await click([...document.querySelectorAll('[role=radio]')].find((b) => b.textContent === 'VIPs'))
  await sleep(900)
  seen.push(`mail from: ${$('[role=radio][aria-checked=true]')?.textContent}`)
  await say('A notification shows the start of the message, and goes once it is read', 2800)
  const before = [...document.querySelectorAll('select')].find((s) => s.getAttribute('aria-labelledby') && /Events remind/.test(document.getElementById(s.getAttribute('aria-labelledby'))?.textContent ?? '') && !/All-day/.test(document.getElementById(s.getAttribute('aria-labelledby'))?.textContent ?? ''))
  before.scrollIntoView({ block: 'center' })
  await sleep(600)
  await say('Events remind 15 minutes before, unless they say')
  pick(before, optionNamed(before, /^15 minutes before/))
  await sleep(1400)
  seen.push(`events remind: ${before.selectedOptions[0].textContent}`)
  await press('Esc', () => key('Escape'))
  await sleep(600)

  await say('An event can remind several times')
  await press('G C', () => (key('g'), key('c')))
  const review = () => [...document.querySelectorAll('.week .event')].find((e) => /Design review/.test(e.textContent))
  await waitFor(review)
  await sleep(700)
  await click(review())
  await sleep(700)
  await press('E', () => key('e'))
  await waitFor(() => $('.event-editor'))
  await sleep(800)
  seen.push(`editor reminders: ${reminders().join(', ')}`)
  await say('It follows Settings until it is given its own', 2200)
  await click([...document.querySelectorAll('.event-reminders button.link')].find((b) => /Add another/.test(b.textContent)))
  await sleep(500)
  const second = document.querySelectorAll('.event-reminder select')[1]
  pick(second, optionNamed(second, /^1 day before/))
  await sleep(1200)
  seen.push(`editor reminders then: ${reminders().join(', ')}`)
  await press('⌘↵', () => keydown($('.event-editor'), 'Enter', { metaKey: true }))
  await sleep(2000)
  await press('E', () => key('e'))
  await waitFor(() => $('.event-editor'))
  await sleep(800)
  seen.push(`saved reminders: ${reminders().join(', ')}`)
  await say('A day before, and 15 minutes before', 2200)
  await press('Esc', () => keydown($('.event-editor'), 'Escape'))
  await sleep(800)
  return seen
}
