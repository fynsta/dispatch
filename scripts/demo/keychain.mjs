// The macOS Keychain for a demo, which never opens the user's own: the file test/fake-keychain.ts answers from in the
// helper's place, made from the seed's `keychain`, [{ p12, password }] (a .p12 file beside the seed, and what opens it),
// each an identity there, with the authorities in it as the Keychain's other certificates. Without them, an empty
// Keychain. Run by run.sh: node keychain.mjs <seed> <file>.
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
