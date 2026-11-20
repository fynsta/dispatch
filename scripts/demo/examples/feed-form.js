// A feed item ending in Substack's subscribe box, whose field and button the feed sends without its site's styles.
async ({ sleep, until, $, click, shot }) => {
  const doc = () => $('iframe.mail')?.contentDocument
  await click([...document.querySelectorAll('.section-rail button')].find((b) => /^Feeds/.test(b.getAttribute('aria-label') ?? '')))
  await until('the list', () => $('.list .list-row'), 10000).catch(() => null)
  await click($('.list .list-row'))
  await until('the form', () => doc()?.querySelector('form'), 15000).catch(() => null)
  await sleep(600)
  const [field, button] = doc().querySelectorAll('form input')
  const look = (el) => { const s = getComputedStyle(el); return `${s.fontFamily.slice(0, 20)} ${s.fontSize}, ${s.borderRadius}, bg ${s.backgroundColor}` }
  await shot('feed-form')
  return [`field: ${look(field)}`, `button: ${look(button)}`]
}
