import { afterEach, describe, expect, it } from 'vitest'
import { resetData } from '../test/electron.js'
import { authority } from '../test/smime.js'
import { certificateFor, encryptionTo, learn } from './keys.js'
import { readIdentity } from './smime.js'

const ca = authority()
const certificateOf = (name, address, dates) => readIdentity(ca.person(name, address, dates).p12(''), '').certificates[0]

afterEach(() => resetData())

describe('keys', () => {
  it('keeps the certificates signed mail brings, and encrypts with the one valid longest', async () => {
    const soon = certificateOf('Anna', 'anna@example.test', { to: new Date(Date.now() + 30 * 24 * 3600_000) })
    const later = certificateOf('Anna', 'anna@example.test')
    learn(later)
    learn(soon)
    learn(soon)
    expect((await certificateFor('anna@example.test')).certificate.equals(later)).toBe(true)
  })

  it('says for whom it has no certificate, and whose can’t be used', async () => {
    learn(certificateOf('Anna', 'anna@example.test'))
    learn(certificateOf('Ben', 'ben@example.test', { from: new Date('2020-01-01'), to: new Date('2021-01-01') }))
    const { certificates, missing, problem } = await encryptionTo(['Anna@example.test', 'ben@example.test', 'carl@example.test', 'dora@example.test'])
    expect(certificates).toHaveLength(1)
    expect(missing).toEqual(['ben@example.test', 'carl@example.test', 'dora@example.test'])
    expect(problem).toBe(
      'Dispatch has no certificate for carl@example.test and dora@example.test: it keeps the one signed mail from them comes with. The certificate for ben@example.test expired on 1 January 2021.',
    )
    expect((await encryptionTo(['anna@example.test'])).problem).toBeNull()
  })
})
