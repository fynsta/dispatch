// The list and the reader as VoiceOver hears them and as more contrast shows them: run with MEDIA=prefers-contrast:more
// or MEDIA=forced-colors:active (and THEME=dark) beside a plain run, SHOTS=<folder> for stills to compare.
async ({ $, say, press, keydown, row, shot, sleep, until }) => {
  const seen = []
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const said = () => $('.list [aria-live]')?.textContent
  seen.push(`contrast more: ${matchMedia('(prefers-contrast: more)').matches}, forced colors: ${matchMedia('(forced-colors: active)').matches}; --muted ${css('--muted')}, --line ${css('--line')}`)

  await say('J moves down the list, and the row it lands on is read out', 1200)
  await press('J', () => keydown(document.body, 'j'))
  seen.push(`after J, read out: "${said()}"`)
  seen.push(`listbox: ${$('[role=listbox]')?.getAttribute('aria-label')}, selected option: "${$('[role=option][aria-selected=true]')?.getAttribute('aria-label')}"`)
  await press('X', () => keydown(document.body, 'x'))
  seen.push(`picked: ${[...document.querySelectorAll('[role=option][aria-checked=true]')].length}`)
  await say('', 0)
  await shot('list')

  await press('↵', () => row(/Q3 numbers/).click())
  await until('the reader', () => $('.reader section.reader-message'), 10000).catch(() => null)
  seen.push(`reader: message named "${$('.reader section.reader-message')?.getAttribute('aria-label')}"`)
  await shot('reader')
  return seen
}
