import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

const PLACES = [47310, 47311]

const hold = (port) =>
  new Promise((resolve, reject) => {
    const place = createServer()
    place.once('error', (e) => (e.code === 'EADDRINUSE' ? resolve(null) : reject(e)))
    place.listen(port, '127.0.0.1', () => resolve(place))
  })

export async function takeTurn({ long = false } = {}) {
  const places = long ? PLACES.slice(-1) : PLACES
  for (let told = false; ; told = true) {
    for (const port of places) {
      const place = await hold(port)
      if (place) return () => place.close()
    }
    if (!told) console.error('Other test runs or demos are going on this Mac; waiting for a turn.')
    await sleep(500)
  }
}

if (import.meta.main) {
  process.stdin.resume().on('end', () => process.exit())
  await takeTurn()
  console.log('go')
}
