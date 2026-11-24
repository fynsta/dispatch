import Foundation
import Security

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
  if [errSecUserCanceled, errSecAuthFailed, errSecInteractionNotAllowed].contains(where: { CFIndex($0) == code }) { refuse("macOS didn’t let Dispatch use this certificate’s key.", "denied") }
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
