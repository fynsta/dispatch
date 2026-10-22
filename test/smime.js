// Certificates for S/MIME tests, made with node-forge, apart from the pkijs that smime.js signs and checks with: an
// authority, and people it gives certificates to, each with a .p12 file as they would get one.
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

/** An authority that makes certificates for addresses. */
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
    /** A person's certificate, with its key, and as a .p12 file that `password` opens. */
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

/** A certificate as DER. */
export const der = (cert) => Buffer.from(forge.asn1.toDer(pki.certificateToAsn1(cert)).getBytes(), 'binary')

/** The certificate, DER, as smime.js takes the authorities of the user's own certificates. */
export const anchor = (ca) => der(ca.cert)

/** The S/MIME message forge makes of `content` (a MIME entity, CRLF) encrypted to `cert`, with the given headers. */
export function encrypted(headers, content, cert) {
  const p7 = forge.pkcs7.createEnvelopedData()
  p7.addRecipient(cert)
  p7.content = forge.util.createBuffer(content.toString('binary'))
  p7.encrypt()
  const body = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary').toString('base64').match(/.{1,76}/g).join('\r\n')
  return Buffer.from(
    `${headers}\r\nMIME-Version: 1.0\r\nContent-Type: application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}\r\n`,
  )
}

/** The multipart/signed message forge makes of `content` (a MIME entity, CRLF), signed by `person`, as other mail apps send. */
export function signed(headers, content, person, ca) {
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
  p7.sign({ detached: true })
  const signature = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary').toString('base64').match(/.{1,76}/g).join('\r\n')
  const b = 'signed-boundary'
  return Buffer.concat([
    Buffer.from(`${headers}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256; boundary="${b}"\r\n\r\n--${b}\r\n`),
    content,
    Buffer.from(`\r\n--${b}\r\nContent-Type: application/pkcs7-signature; name=smime.p7s\r\nContent-Transfer-Encoding: base64\r\n\r\n${signature}\r\n--${b}--\r\n`),
  ])
}
