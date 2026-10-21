import AppKit
import SwiftMail

/// A message being written. Codable and Hashable so a compose window can be opened for it.
struct Draft: Codable, Hashable {
    var id = UUID()
    var accountID: UUID?
    var to = ""
    var cc = ""
    var bcc = ""
    var subject = ""
    var body = ""
    var attachments: [URL] = []
    var inReplyTo: String?
    var references: [String] = []
}

extension Draft {
    enum Kind { case reply, replyAll, forward }

    @MainActor
    init(_ kind: Kind, to message: Message, account: Account) {
        let header = message.header
        let date = header.date?.formatted(date: .abbreviated, time: .shortened) ?? ""
        let text = message.textBody ?? message.htmlBody.map(Self.plainText) ?? ""
        accountID = account.id
        switch kind {
        case .reply, .replyAll:
            let sender = header.replyToAddresses.isEmpty ? header.fromAddresses : header.replyToAddresses
            to = Self.list(sender.mailboxes)
            if kind == .replyAll {
                let others = (header.toAddresses + header.ccAddresses).mailboxes
                    .filter { $0.address.caseInsensitiveCompare(account.email) != .orderedSame }
                cc = Self.list(others)
            }
            subject = Self.prefixed("Re:", header.subject)
            let quote = text.split(separator: "\n", omittingEmptySubsequences: false).map { "> \($0)" }
            body = "\n\nOn \(date), \(header.from ?? "") wrote:\n" + quote.joined(separator: "\n")
            if let id = header.messageId {
                inReplyTo = id.description
                references = (header.references ?? []).map(\.description) + [id.description]
            }
        case .forward:
            subject = Self.prefixed("Fwd:", header.subject)
            body = """


                ---------- Forwarded message ---------
                From: \(header.from ?? "")
                Date: \(date)
                Subject: \(header.subject ?? "")
                To: \(header.to.joined(separator: ", "))

                \(text)
                """
        }
    }

    func email(from account: Account) throws -> Email {
        let recipients = Self.addresses(to)
        guard !(recipients + Self.addresses(cc) + Self.addresses(bcc)).isEmpty else {
            throw MailError(message: "Add at least one recipient.")
        }
        var email = Email(
            sender: EmailAddress(name: account.name, address: account.email),
            recipients: recipients,
            ccRecipients: Self.addresses(cc),
            bccRecipients: Self.addresses(bcc),
            subject: subject,
            textBody: body,
            attachments: try attachments.map { try Attachment(fileURL: $0) }
        )
        var headers: [String: String] = [:]
        headers["In-Reply-To"] = inReplyTo
        if !references.isEmpty { headers["References"] = references.joined(separator: " ") }
        email.additionalHeaders = headers.isEmpty ? nil : headers
        return email
    }

    private static func addresses(_ text: String) -> [EmailAddress] {
        AddressParser.parseAddressList(text).mailboxes
    }

    private static func list(_ addresses: [EmailAddress]) -> String {
        addresses.map(\.description).joined(separator: ", ")
    }

    private static func prefixed(_ prefix: String, _ subject: String?) -> String {
        let subject = subject ?? ""
        return subject.lowercased().hasPrefix(prefix.lowercased()) ? subject : "\(prefix) \(subject)"
    }

    @MainActor
    private static func plainText(_ html: String) -> String {
        let options: [NSAttributedString.DocumentReadingOptionKey: Any] = [
            .documentType: NSAttributedString.DocumentType.html,
            .characterEncoding: String.Encoding.utf8.rawValue,
        ]
        return (try? NSAttributedString(data: Data(html.utf8), options: options, documentAttributes: nil))?.string ?? ""
    }
}
