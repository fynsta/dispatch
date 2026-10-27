// Photon for a demo, for scripts/demo/run.sh: the seed's `places` answered as Photon answers a search, so that no video
// asks the real service (server/calendar/places.js reads its address from DISPATCH_PHOTON).
//
//   node scripts/demo/photon.mjs <port> <seed.json>
//
// A place is { name, street, housenumber, city, country }; one whose name or town holds what was asked for is found.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const [port, seedFile] = process.argv.slice(2)
const places = seedFile ? (JSON.parse(readFileSync(seedFile, 'utf8')).places ?? []) : []
const plain = (text) => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

createServer((req, res) => {
  const q = plain(new URL(req.url, 'http://localhost').searchParams.get('q'))
  const features = places.filter((p) => plain(`${p.name} ${p.city}`).includes(q)).map((properties) => ({ type: 'Feature', properties }))
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'FeatureCollection', features }))
}).listen(Number(port), '127.0.0.1')
