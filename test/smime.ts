import { generateKeyPairSync } from 'node:crypto'
import forge from 'node-forge'

const { pki } = forge

function keys() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const key = pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }))
  return { key, publicKey: pki.setRsaPublicKey(key.n, key.e) }
}

function certificate({ subject, publicKey, issuer, signer, serial, from, to, extensions }) {
  const cert = pki.createCertificate()
  cert.publicKey = publicKey
  cert.serialNumber = serial
  cert.validity.notBefore = from
  cert.validity.notAfter = to
  cert.setSubject(subject)
  cert.setIssuer(issuer)
  cert.setExtensions(extensions)
  cert.sign(signer, forge.md.sha256.create())
  return cert
}

const year = 365 * 24 * 3600_000

export function authority(name = 'Test Authority') {
  const { key, publicKey } = keys()
  const subject = [{ name: 'organizationName', value: name }, { name: 'commonName', value: `${name} Root` }]
  const cert = certificate({
    subject,
    publicKey,
    issuer: subject,
    signer: key,
    serial: '01',
    from: new Date(Date.now() - year),
    to: new Date(Date.now() + 10 * year),
    extensions: [{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true }],
  })
  let serial = 1
  return {
    cert,
    person(name, address, { from = new Date(Date.now() - 24 * 3600_000), to = new Date(Date.now() + year), use = { emailProtection: true } } = {}) {
      const own = keys()
      const personal = certificate({
        subject: [{ name: 'commonName', value: name }],
        publicKey: own.publicKey,
        issuer: subject,
        signer: key,
        serial: (++serial).toString(16).padStart(2, '0'),
        from,
        to,
        extensions: [
          { name: 'subjectAltName', altNames: [{ type: 1, value: address }] },
          { name: 'extKeyUsage', ...use },
          { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
        ],
      })
      const p12 = (password, algorithm = 'aes256') =>
        Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(own.key, [personal, cert], password, { algorithm })).getBytes(), 'binary')
      return { cert: personal, key: own.key, p12 }
    },
  }
}

export const der = (cert) => Buffer.from(forge.asn1.toDer(pki.certificateToAsn1(cert)).getBytes(), 'binary')

export const anchor = (ca) => der(ca.cert)

const base64Of = (p7) => Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary').toString('base64').match(/.{1,76}/g).join('\r\n')

const enclosed = (headers, type, body) =>
  Buffer.from(`${headers}\r\nMIME-Version: 1.0\r\nContent-Type: application/pkcs7-mime; smime-type=${type}; name="smime.p7m"\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}\r\n`)

export function encrypted(headers, content, cert) {
  const p7 = forge.pkcs7.createEnvelopedData()
  p7.addRecipient(cert)
  p7.content = forge.util.createBuffer(content.toString('binary'))
  p7.encrypt()
  return enclosed(headers, 'enveloped-data', base64Of(p7))
}

export function signature(content, person, ca, { detached }) {
  const p7 = forge.pkcs7.createSignedData()
  p7.content = forge.util.createBuffer(content.toString('binary'))
  p7.addCertificate(person.cert)
  p7.addCertificate(ca.cert)
  p7.addSigner({
    key: person.key,
    certificate: person.cert,
    digestAlgorithm: pki.oids.sha256,
    authenticatedAttributes: [{ type: pki.oids.contentType, value: pki.oids.data }, { type: pki.oids.messageDigest }, { type: pki.oids.signingTime, value: new Date() }],
  })
  p7.sign({ detached })
  return base64Of(p7)
}

export const opaque = (headers, content, person, ca) => enclosed(headers, 'signed-data', signature(content, person, ca, { detached: false }))

export function signed(headers, content, person, ca, p7s = signature(content, person, ca, { detached: true })) {
  const b = 'signed-boundary'
  return Buffer.concat([
    Buffer.from(`${headers}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256; boundary="${b}"\r\n\r\n--${b}\r\n`),
    content,
    Buffer.from(`\r\n--${b}\r\nContent-Type: application/pkcs7-signature; name=smime.p7s\r\nContent-Transfer-Encoding: base64\r\n\r\n${p7s}\r\n--${b}--\r\n`),
  ])
}
