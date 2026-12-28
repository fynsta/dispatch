import { readFileSync } from 'node:fs'
import { BUNDLE, bundled } from '../../tools/ios-line.mjs'

const lines = (code) => code.replaceAll('\r\n', '\n')

if (lines(readFileSync(BUNDLE, 'utf8')) !== lines(await bundled())) {
  console.error(`${BUNDLE} is out of date with its sources: run \`npm run bundle:ios\` and commit it`)
  process.exit(1)
}
