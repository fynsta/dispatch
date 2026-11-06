// A feed item ending in Substack's subscribe box, whose field and button the feed sends without its site's styles.
async ({ sleep, $, click, shot }) => {
  const doc = () => $('iframe.mail')?.contentDocument
  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  for (let i = 0; i < 40 && !$('.list .list-row'); i++) await sleep(250)
  await click($('.list .list-row'))
  for (let i = 0; i < 60 && !doc()?.querySelector('form'); i++) await sleep(250)
  await sleep(600)
  const [field, button] = doc().querySelectorAll('form input')
  const look = (el) => { const s = getComputedStyle(el); return `${s.fontFamily.slice(0, 20)} ${s.fontSize}, ${s.borderRadius}, bg ${s.backgroundColor}` }
  await shot('feed-form')
  return [`field: ${look(field)}`, `button: ${look(button)}`]
}
