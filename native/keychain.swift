// The macOS Keychain's certificates for Dispatch, through the Security framework (see server/trust/keychain.js, which runs
// this): the identities there, a certificate with the private key that goes with it, such as Apple's Mail uses, and the
// two things Dispatch asks of the key: a signature, and opening the key an encrypted message came with. The key never
// leaves the Keychain, so macOS decides whether Dispatch may use it: it asks the user once, with "Always Allow".
// One command a run, its input as JSON on stdin and its answer as JSON on stdout; a refusal is { "error", "code" } and
// exit status 1. In the test build (-D TESTING), DISPATCH_KEYCHAIN names a keychain file to look in alone, in place of the user's own.
//
//   identities                              → [{ certificate }]: base64 DER, those with a key that can sign or decrypt
//   certificates                            → [{ certificate }]: every certificate there, base64 DER, which an identity's chain is made of
//   sign { certificate, data, algorithm }   → { signature }: `algorithm` rsa-sha256, rsa-sha384, rsa-sha512 or ecdsa-sha256
//   decrypt { certificate, data, algorithm } → { data }: `algorithm` pkcs1, oaep-sha1 or oaep-sha256; the key a message wrapped

import Foundation
import Security

func answer(_ value: Any) -> Never {
  let data = try! JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
  FileHandle.standardOutput.write(data)
  exit(0)
}

func refuse(_ message: String, _ code: String = "failed") -> Never {
  let data = try! JSONSerialization.data(withJSONObject: ["error": message, "code": code])
  FileHandle.standardOutput.write(data)
  exit(1)
}

func input() -> [String: Any] {
  let data = FileHandle.standardInput.readDataToEndOfFile()
  if data.isEmpty { return [:] }
  guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { refuse("The input is not JSON.") }
  return object
}

// Only the build the tests use (-D TESTING, dispatch-keychain-test) looks in a keychain file of its own, which no newer
// call opens; the one in the app has none of this.
#if TESTING
func limitToTestKeychain(_ query: inout [String: Any]) {
  guard let path = ProcessInfo.processInfo.environment["DISPATCH_KEYCHAIN"] else { return }
  var keychain: SecKeychain?
  guard SecKeychainOpen(path, &keychain) == errSecSuccess, let keychain = keychain else { refuse("That keychain can’t be opened.") }
  query[kSecMatchSearchList as String] = [keychain]
}
#else
func limitToTestKeychain(_ query: inout [String: Any]) {}
#endif

func identities() -> [SecIdentity] {
  var query: [String: Any] = [
    kSecClass as String: kSecClassIdentity,
    kSecMatchLimit as String: kSecMatchLimitAll,
    kSecReturnRef as String: true,
  ]
  limitToTestKeychain(&query)
  var found: CFTypeRef?
  guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let list = found as? [SecIdentity] else { return [] }
  return list
}

func certificateData(_ identity: SecIdentity) -> Data? {
  var certificate: SecCertificate?
  guard SecIdentityCopyCertificate(identity, &certificate) == errSecSuccess, let certificate = certificate else { return nil }
  return SecCertificateCopyData(certificate) as Data
}

func key(_ request: [String: Any]) -> SecKey {
  guard let encoded = request["certificate"] as? String, let wanted = Data(base64Encoded: encoded) else { refuse("No certificate was named.") }
  guard let identity = identities().first(where: { certificateData($0) == wanted }) else { refuse("That certificate isn’t in the Keychain.", "missing") }
  var key: SecKey?
  let status = SecIdentityCopyPrivateKey(identity, &key)
  guard status == errSecSuccess, let key = key else { refuse("The Keychain wouldn’t give Dispatch the private key.", "denied") }
  return key
}

func data(_ request: [String: Any]) -> Data {
  guard let encoded = request["data"] as? String, let data = Data(base64Encoded: encoded) else { refuse("There was nothing to work on.") }
  return data
}

func failed(_ error: Unmanaged<CFError>?) -> Never {
  let code = error.map { CFErrorGetCode($0.takeRetainedValue()) } ?? 0
  // errSecUserCanceled, errSecAuthFailed, errSecInteractionNotAllowed
  if code == -128 || code == -25293 || code == -25308 { refuse("macOS didn’t let Dispatch use this certificate’s key.", "denied") }
  refuse("The Keychain couldn’t use this certificate’s key (\(code)).")
}

func certificates() -> [Data] {
  var query: [String: Any] = [
    kSecClass as String: kSecClassCertificate,
    kSecMatchLimit as String: kSecMatchLimitAll,
    kSecReturnRef as String: true,
  ]
  limitToTestKeychain(&query)
  var found: CFTypeRef?
  guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let list = found as? [SecCertificate] else { return [] }
  return list.map { SecCertificateCopyData($0) as Data }
}

let command = CommandLine.arguments.dropFirst().first ?? ""
switch command {
case "identities":
  answer(identities().compactMap { identity -> [String: Any]? in
    guard let der = certificateData(identity) else { return nil }
    return ["certificate": der.base64EncodedString()]
  })
case "certificates":
  answer(certificates().map { ["certificate": $0.base64EncodedString()] })
case "sign":
  let request = input()
  let algorithms: [String: SecKeyAlgorithm] = [
    "rsa-sha256": .rsaSignatureMessagePKCS1v15SHA256,
    "rsa-sha384": .rsaSignatureMessagePKCS1v15SHA384,
    "rsa-sha512": .rsaSignatureMessagePKCS1v15SHA512,
    "ecdsa-sha256": .ecdsaSignatureMessageX962SHA256,
  ]
  guard let algorithm = (request["algorithm"] as? String).flatMap({ algorithms[$0] }) else { refuse("That kind of signature isn’t supported.") }
  var error: Unmanaged<CFError>?
  guard let signature = SecKeyCreateSignature(key(request), algorithm, data(request) as CFData, &error) else { failed(error) }
  answer(["signature": (signature as Data).base64EncodedString()])
case "decrypt":
  let request = input()
  let algorithms: [String: SecKeyAlgorithm] = ["pkcs1": .rsaEncryptionPKCS1, "oaep-sha1": .rsaEncryptionOAEPSHA1, "oaep-sha256": .rsaEncryptionOAEPSHA256]
  guard let algorithm = (request["algorithm"] as? String).flatMap({ algorithms[$0] }) else { refuse("That kind of encryption isn’t supported.") }
  var error: Unmanaged<CFError>?
  guard let opened = SecKeyCreateDecryptedData(key(request), algorithm, data(request) as CFData, &error) else { failed(error) }
  answer(["data": (opened as Data).base64EncodedString()])
default:
  refuse("Unknown command.")
}
