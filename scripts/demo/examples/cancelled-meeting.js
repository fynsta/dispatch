// A meeting called off in Outlook: it stays in the calendar, hollow and struck through, and Outlook's mail about it,
// which carries only a link, shows the meeting it calls off as Exchange tells of it, with Remove from calendar while it
// is still there, and when it never was. Run with PROVIDERS=1, against
// the Microsoft stand-ins in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, click, pointAt, row }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  const button = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent.trim()))
  const events = (selector) => [...document.querySelectorAll(selector)].map((n) => `${n.querySelector('.event-title')?.textContent.trim()}${n.classList.contains('cancelled') ? ' (cancelled)' : ''}`)
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await say('An Outlook account at work, its calendars shown', 2000)
  await press('⌘K', () => key('k', { metaKey: true }))
  await until('the palette', () => $('.palette-input input'))
  const input = $('.palette-input input')
  input.focus()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Manage calendars')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(500)
  await press('↵', () => keydown(input, 'Enter'))
  await until('the calendars sheet', () => inSheet(/Show its calendars/))
  await click(inSheet(/Show its calendars/))
  await until('the calendars', () => /Calendar/.test($('.sheet')?.textContent ?? '') && !inSheet(/Show its calendars/))
  await sleep(800)
  await press('Esc', () => key('Escape'))
  await sleep(400)

  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => [...document.querySelectorAll('.week .event')].some((e) => /Tomas/.test(e.textContent)))
  await sleep(600)
  seen.push(`week: ${events('.week .event').join(', ')}`)
  const called = [...document.querySelectorAll('.week .event')].find((e) => /Tomas/.test(e.textContent))
  await pointAt(called, 600)
  await say('Tomas called off the mentoring. Outlook keeps it in the calendar until it is removed: hollow, struck through', 3800)
  await pointAt(null)

  await press('G I', () => (key('g'), key('i')))
  await until('the inbox', () => row(/Mila x Tomas/))
  await click(row(/Mila x Tomas/))
  await until('the card', () => $('.invite.cancelled'))
  await sleep(600)
  seen.push(`card: ${$('.invite').textContent.replace(/\s+/g, ' ').trim()}`)
  await say('Outlook’s mail carries no invitation, only a link. Exchange tells Dispatch what it calls off, and the calendar has it, to remove', 4400)
  await press('D', () => key('d'))
  await until('the day', () => [...document.querySelectorAll('.day-panel .event, aside .event')].some((e) => /Tomas/.test(e.textContent)))
  await sleep(600)
  seen.push(`day: ${events('.day-panel .event, aside .event').join(', ')}`)
  await say('D shows its day beside the mail, the meeting struck through', 2800)

  await click(button(/Remove from calendar/))
  await until('the confirm', () => button(/^Delete\s*↵$/))
  seen.push(`asked: ${$('.sheet, .dialog, [role="dialog"]')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 120)}`)
  await sleep(500)
  await click(button(/^Delete\s*↵$/))
  await until('removed', () => /Removed from your calendar/.test($('.invite')?.textContent ?? ''), 30000)
  await sleep(600)
  seen.push(`card after: ${$('.invite').textContent.replace(/\s+/g, ' ').trim()}`)
  seen.push(`day after: ${events('.day-panel .event, aside .event').join(', ')}`)
  await say('Removed from the calendar; the card says so', 2800)

  await press('G C', () => (key('g'), key('c')))
  await sleep(1200)
  seen.push(`week after: ${events('.week .event').join(', ')}`)
  await say('Lena’s, from someone else, is left as it is', 2400)

  await press('G I', () => (key('g'), key('i')))
  await until('the inbox', () => row(/Mila x Jonas/))
  await click(row(/Mila x Jonas/))
  await until('Jonas’s card', () => /Not in your calendar/.test($('.invite')?.textContent ?? ''))
  await sleep(600)
  seen.push(`jonas: ${$('.invite').textContent.replace(/\s+/g, ' ').trim()}`)
  await say('Jonas’s 1:1 was removed in Outlook and never in Dispatch’s calendar: Exchange still says when it was', 4000)

  await press('G I', () => (key('g'), key('i')))
  await until('the inbox', () => row(/Mila x Tomas/))
  await click(row(/Mila x Tomas/))
  await until('Tomas’s card again', () => /Tomas/.test($('.reader')?.textContent ?? '') && /Not in your calendar/.test($('.invite')?.textContent ?? ''))
  await sleep(600)
  seen.push(`hassan again: ${$('.invite').textContent.replace(/\s+/g, ' ').trim()}`)
  await say('Coming back to Tomas’s mail, its card is still there', 2800)
  await say('')
  return seen
}
