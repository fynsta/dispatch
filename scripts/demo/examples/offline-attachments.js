// Recent mail is kept as it came, so offline a message never opened here shows its files and saves them.
async ({ sleep, $, say, press, keydown, click, row, network }) => {
  const seen = []
  const files = () => [...document.querySelectorAll('.conversation .attachment .file')].map((a) => a.textContent.trim())
  const until = async (check, what, ms = 40000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Never saw ${what}`)
      await sleep(200)
    }
  }
  try {
    await until(() => row(/Your ticket to Hamburg/), 'the ticket in the list')
    // The copy keeps recent mail whole in its sync round.
    await sleep(9000)
    await say('Now the connection is gone', 1800)
    await network(false)
    await sleep(1000)
    await say('This message was never opened here', 2000)
    await click(row(/Your ticket to Hamburg/))
    await until(() => files().length, 'its attachments', 20000)
    await sleep(1200)
    seen.push(`offline, attachments: ${files().join(' | ')}`)
    await say('Its attachments are kept on this Mac', 2400)
    const ticket = [...document.querySelectorAll('.conversation .attachment .file')].find((a) => /Ticket/.test(a.textContent))
    await click(ticket)
    await sleep(2500)
    await say('…and save offline, as they came', 2400)
    seen.push(`notice: ${$('[role=status]')?.textContent.trim() || 'none'}`)
    await network(true)
    return seen
  } catch (e) {
    return [...seen, `failed: ${e.message}`]
  }
}
