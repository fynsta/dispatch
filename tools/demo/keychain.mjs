import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { readIdentity } from '../../server/trust/smime.ts'
import { keychainFile } from '../../test/fake-keychain.ts'

const [seedFile, file] = process.argv.slice(2)
const seed = seedFile ? JSON.parse(readFileSync(seedFile, 'utf8')).keychain ?? [] : []
const identities = []
const others = []
for (const entry of seed) {
  const { certificates: [leaf, ...rest], key } = readIdentity(readFileSync(join(dirname(seedFile), entry.p12)), entry.password)
  identities.push({ certificate: leaf, key })
  others.push(...rest)
}
keychainFile(file, identities, { others })
