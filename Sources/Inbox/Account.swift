import Foundation

enum AccountKind: String, Codable, CaseIterable, Identifiable {
    case gmail, microsoft, other

    var id: Self { self }

    var title: String {
        switch self {
        case .gmail: "Gmail"
        case .microsoft: "Microsoft 365"
        case .other: "Other (IMAP)"
        }
    }
}

struct Account: Codable, Identifiable, Hashable {
    var id = UUID()
    var kind: AccountKind
    var name = ""
    var email = ""
    var username = ""
    var imapHost = ""
    var imapPort = 993
    var smtpHost = ""
    var smtpPort = 587
    var microsoftClientID = ""
    var microsoftTenant = "organizations"

    init(kind: AccountKind) {
        self.kind = kind
        switch kind {
        case .gmail: (imapHost, smtpHost, smtpPort) = ("imap.gmail.com", "smtp.gmail.com", 465)
        case .microsoft: (imapHost, smtpHost) = ("outlook.office365.com", "smtp.office365.com")
        case .other: break
        }
    }

    var login: String { username.isEmpty ? email : username }

    /// Gmail and Exchange file what SMTP sends into Sent themselves; other hosts need a copy appended over IMAP.
    var appendsSentCopy: Bool { kind == .other }
}
