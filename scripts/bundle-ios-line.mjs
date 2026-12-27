import { writeFileSync } from 'node:fs'
import { BUNDLE, bundled } from '../tools/ios-line.mjs'

writeFileSync(BUNDLE, await bundled())
