import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { hasWords } from '../../server/text/fold.ts'

const [port, seedFile] = process.argv.slice(2)
const places = seedFile ? (JSON.parse(readFileSync(seedFile, 'utf8')).places ?? []) : []

createServer((req, res) => {
  const q = new URL(req.url, 'http://localhost').searchParams.get('q') ?? ''
  const features = places.filter((p) => hasWords(`${p.name} ${p.city}`, q)).map((properties) => ({ type: 'Feature', properties }))
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'FeatureCollection', features }))
}).listen(Number(port), '127.0.0.1')
