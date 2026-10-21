import AppKit
import AuthenticationServices
import CryptoKit
import Foundation

/// OAuth 2.0 with PKCE against Microsoft Entra ID, for IMAP and SMTP on Exchange Online.
enum MicrosoftAuth {
    static let callbackScheme = "com.fynsta.inbox"
    private static let redirectURI = "\(callbackScheme)://oauth"
    private static let scope = "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access"

    /// Shows Microsoft's sign-in page and stores the refresh token it grants in the keychain.
    @MainActor
    static func signIn(_ account: Account) async throws {
        let verifier = randomString()
        let state = randomString()
        var authorize = URLComponents(url: endpoint(account, "authorize"), resolvingAgainstBaseURL: false)!
        authorize.queryItems = [
            URLQueryItem(name: "client_id", value: account.microsoftClientID),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
            URLQueryItem(name: "scope", value: scope),
            URLQueryItem(name: "login_hint", value: account.email),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
        ]
        let callback = try await WebSignIn().start(authorize.url!)
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in items.first { $0.name == name }?.value }
        if let error = value("error_description") ?? value("error") { throw MailError(message: error) }
        guard value("state") == state, let code = value("code") else { throw MailError(message: "Microsoft returned no sign-in code.") }
        try await redeem(account, ["grant_type": "authorization_code", "code": code, "redirect_uri": redirectURI, "code_verifier": verifier])
    }

    static func accessToken(for account: Account) async throws -> String {
        guard let refreshToken = Keychain.secret(for: account) else {
            throw MailError(message: "Sign in to \(account.email) with Microsoft in Settings.")
        }
        return try await redeem(account, ["grant_type": "refresh_token", "refresh_token": refreshToken])
    }

    @discardableResult
    private static func redeem(_ account: Account, _ grant: [String: String]) async throws -> String {
        var request = URLRequest(url: endpoint(account, "token"))
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let fields = grant.merging(["client_id": account.microsoftClientID, "scope": scope]) { $1 }
        let unreserved = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
        request.httpBody = Data(fields.map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: unreserved)!)" }.joined(separator: "&").utf8)
        let (data, _) = try await URLSession.shared.data(for: request)
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let response = try decoder.decode(TokenResponse.self, from: data)
        guard let accessToken = response.accessToken else {
            throw MailError(message: response.errorDescription ?? "Microsoft refused the token request.")
        }
        // Microsoft rotates refresh tokens, so the newest replaces the stored one.
        if let refreshToken = response.refreshToken { try Keychain.setSecret(refreshToken, for: account) }
        return accessToken
    }

    private static func endpoint(_ account: Account, _ name: String) -> URL {
        URL(string: "https://login.microsoftonline.com/\(account.microsoftTenant)/oauth2/v2.0/\(name)")!
    }

    private static func randomString() -> String {
        base64URL(Data((0..<32).map { _ in UInt8.random(in: .min ... .max) }))
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

private struct TokenResponse: Decodable {
    let accessToken: String?
    let refreshToken: String?
    let errorDescription: String?
}

/// Shows a sign-in page and returns the URL it redirects to.
@MainActor
private final class WebSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    func start(_ url: URL) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            session = ASWebAuthenticationSession(url: url, callbackURLScheme: MicrosoftAuth.callbackScheme) { callback, error in
                if let callback {
                    continuation.resume(returning: callback)
                } else {
                    continuation.resume(throwing: error ?? URLError(.cancelled))
                }
            }
            session?.presentationContextProvider = self
            session?.start()
        }
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated { NSApp.keyWindow ?? ASPresentationAnchor() }
    }
}
