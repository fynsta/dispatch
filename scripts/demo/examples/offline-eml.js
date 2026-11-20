// A message saves as .eml while its server can't be reached, from the copy on this Mac; the file saved is read back here.
async ({ sleep, until, $, say, press, keydown, typeIn, click, network }) => {
  const seen = []
  const toast = () => $('[role=status]')?.textContent.trim() ?? ''
  const rows = () => [...document.querySelectorAll('.list-row')]
  // The file saved, as it is made: the window's policy lets nothing fetch a blob: address back.
  const saved = []
  const blobs = new Map()
  const objectUrl = URL.createObjectURL
  URL.createObjectURL = (blob) => {
    const url = objectUrl(blob)
    blobs.set(url, blob)
    return url
  }
  const clickLink = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () {
    saved.push({ blob: blobs.get(this.href), name: this.download })
    return clickLink.call(this)
  }
  const palette = async (words) => {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn($('.palette input'), words, 45)
    await sleep(500)
    await press('↵', () => keydown($('.palette input'), 'Enter'))
  }
  try {
    await until('the list', () => rows().length, 40000)
    await sleep(1200)
    const first = rows()[0]
    seen.push(`opening: ${first.querySelector('.subject')?.textContent}`)
    await click(first)
    await until('the message open', () => $('.conversation .reader-message'), 40000)
    // The copy keeps the message's HTML in its sync round.
    await sleep(9000)
    await say('Now the connection is gone', 1800)
    await network(false)
    await sleep(1000)
    await palette('save as .eml')
    await until('the .eml saved, or why not', () => saved.length || /reached|wrong|gone/i.test(toast()))
    await sleep(800)
    if (!saved.length) seen.push(`not saved: ${toast()}`)
    else {
      const text = await saved[0].blob.text()
      seen.push(`saved “${saved[0].name}”: ${/^Subject: .*$/m.exec(text)?.[0]}, ${/^From: .*$/m.exec(text)?.[0]}, ${text.length} bytes`)
      await say(`Saved “${saved[0].name}”, offline`, 2400)
    }
    seen.push(`notice: ${toast() || 'none'}`)
    await network(true)
    return seen
  } catch (e) {
    return [...seen, `failed: ${e.message}`, `notice: ${toast()}`]
  } finally {
    HTMLAnchorElement.prototype.click = clickLink
    URL.createObjectURL = objectUrl
  }
}
