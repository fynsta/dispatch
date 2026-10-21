import Foundation
import Security

/// An account's password, or for Microsoft its OAuth refresh token, in the login keychain.
enum Keychain {
    private static let service = "com.fynsta.inbox"

    static func secret(for account: Account) -> String? {
        var item: CFTypeRef?
        let query = query(account).merging([kSecReturnData as String: true]) { $1 }
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    static func setSecret(_ secret: String, for account: Account) throws {
        deleteSecret(for: account)
        let item = query(account).merging([kSecValueData as String: Data(secret.utf8)]) { $1 }
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    static func deleteSecret(for account: Account) {
        SecItemDelete(query(account) as CFDictionary)
    }

    private static func query(_ account: Account) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account.id.uuidString,
        ]
    }
}

struct KeychainError: LocalizedError {
    let status: OSStatus
    var errorDescription: String? { SecCopyErrorMessageString(status, nil) as String? ?? "Keychain error \(status)" }
}
