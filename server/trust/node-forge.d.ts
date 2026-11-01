// What server/trust/smime.ts uses of node-forge, which ships no types: reading .p12 files, RSA PKCS#1 v1.5 decryption and
// building enveloped-data messages.
declare module 'node-forge' {
  /** An ASN.1 value, as it is read from or written to DER. */
  export type Asn1 = { readonly type: number; readonly value: unknown }
  export type ByteBuffer = { getBytes(): string }
  export type PrivateKey = { decrypt(data: string, scheme: string): string }
  export type Certificate = { readonly serialNumber: string }
  export type Bag = { key?: PrivateKey; cert?: Certificate; asn1: Asn1 }
  export type Pkcs12 = { getBags(filter: { bagType: string }): Record<string, Bag[] | undefined> }
  export type EnvelopedData = {
    content: ByteBuffer
    addRecipient(certificate: Certificate): void
    encrypt(key: undefined, cipher: string): void
    toAsn1(): Asn1
  }
  const forge: {
    util: { createBuffer(bytes: string): ByteBuffer }
    asn1: { fromDer(bytes: ByteBuffer): Asn1; toDer(asn1: Asn1): ByteBuffer }
    pki: {
      oids: Record<string, string>
      privateKeyFromAsn1(asn1: Asn1): PrivateKey
      privateKeyToAsn1(key: PrivateKey): Asn1
      wrapRsaPrivateKey(asn1: Asn1): Asn1
      certificateFromAsn1(asn1: Asn1): Certificate
      certificateToAsn1(certificate: Certificate): Asn1
    }
    pkcs7: { createEnvelopedData(): EnvelopedData }
    pkcs12: { pkcs12FromAsn1(asn1: Asn1, strict: boolean, password: string): Pkcs12 }
  }
  export default forge
}
