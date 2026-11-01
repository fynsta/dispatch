// The macOS Keychain for a demo, which never opens the user's own: the file test/fake-keychain.ts answers from in the
// helper's place, made from the seed's `keychain`, [{ p12, password }] (a .p12 file beside the seed, and what opens it),
// each an identity there, with the authorities in it as the Keychain's other certificates. Without them, an empty
// Keychain. Run by run.sh: node keychain.mjs <seed> <file>.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import forge from 'node-forge'
import { keychainFile } from '../../test/fake-keychain.ts'

const [seedFile, file] = process.argv.slice(2)
const seed = seedFile ? JSON.parse(readFileSync(seedFile, 'utf8')).keychain ?? [] : []
const der = (asn1) => Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary')
const identities = []
const others = []
for (const entry of seed) {
  const pfx = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(readFileSync(join(dirname(seedFile), entry.p12)).toString('binary'))), false, entry.password ?? '')
  const bags = (type) => pfx.getBags({ bagType: type })[type] ?? []
  const key = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)][0].key
  const certs = bags(forge.pki.oids.certBag).map((bag) => bag.cert)
  const leaf = certs.find((c) => c.publicKey.n.compareTo(key.n) === 0)
  identities.push({ certificate: der(forge.pki.certificateToAsn1(leaf)), key: der(forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(key))) })
  others.push(...certs.filter((c) => c !== leaf).map((c) => der(forge.pki.certificateToAsn1(c))))
}
keychainFile(file, identities, { others })
