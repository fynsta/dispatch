// New mail is kept with its text and HTML as it arrives, by the connection idling in the inbox: with the mail servers gone
// a moment later, it still opens in full, not just its first lines.
async ({ sleep, $, say, click, row, deliver, network }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const shown = () => $('.reader-message iframe')?.contentDocument?.body?.innerText.replace(/\s+/g, ' ').trim() ?? $('.reader-message .body, .reader-message')?.innerText.replace(/\s+/g, ' ').trim() ?? ''

  try {
    await say('Lena sends the venue options', 2000)
    await deliver({
      to: 'mila@test.local',
      from: 'Lena Vogel <lena@test.local>',
      subject: 'Venue options for the offsite',
      html: '<h2>Three venues</h2><p>Here is what I found for May:</p><ul><li><b>Kulturhaus</b>, 40 people, with a garden</li><li><b>Alte Fabrik</b>, 60 people, near the station</li><li><b>Seehof</b>, 35 people, on the lake</li></ul><p>Which one do you like best?</p>',
    })
    await until(() => row(/Venue options/))
    seen.push(`arrived: ${row(/Venue options/).innerText.replace(/\s+/g, ' ').slice(0, 80)}`)
    // The connection that heard of it fetches its text and HTML just after.
    await sleep(2500)
    await say('The connection goes away…', 1800)
    await network(false)
    await sleep(800)
    await click(row(/Venue options/))
    await until(() => /Seehof/.test(shown()), 15000)
    seen.push(`opened offline: ${shown().slice(0, 160)}`)
    await say('…and it opens in full, as it was kept when it arrived', 3200)
    await network(true)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `shown: ${shown().slice(0, 200)}`)
  }
  return seen
}
