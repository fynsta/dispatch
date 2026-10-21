import Foundation
import SwiftMail

/// One account's IMAP connection. Commands run one at a time, so no SELECT lands between another folder's SELECT and FETCH.
actor MailClient {
    struct Page {
        var messages: [MessageSummary]
        /// Sequence number of the newest message older than this page; nil when the folder has none left.
        var olderEnd: Int?
    }

    let account: Account
    private var server: IMAPServer?
    private var queue: Task<Void, Never>?
    private var folderList: [Folder] = []

    init(account: Account) {
        self.account = account
    }

    func folders() async throws -> [Folder] {
        let id = account.id
        folderList = try await run { Folder.folders(try await $0.listMailboxes(), accountID: id) }
        return folderList
    }

    /// The newest `size` messages ending at sequence number `end`, or at the newest message.
    func page(_ folder: String, endingAt end: Int? = nil, size: Int = 50) async throws -> Page {
        let id = account.id
        return try await run { imap in
            let count = try await imap.selectMailbox(folder).messageCount
            let last = min(end ?? count, count)
            guard last > 0 else { return Page(messages: [], olderEnd: nil) }
            let first = max(1, last - size + 1)
            let infos = try await imap.fetchMessageInfosBulk(using: SequenceNumberSet(first...last))
            return Page(
                messages: infos.compactMap { MessageSummary(accountID: id, folder: folder, info: $0) },
                olderEnd: first > 1 ? first - 1 : nil
            )
        }
    }

    func search(_ text: String, in folder: String, size: Int = 100) async throws -> [MessageSummary] {
        let id = account.id
        return try await run { imap in
            try await imap.selectMailbox(folder)
            let result: ExtendedSearchResult<UID> = try await imap.extendedSearch(criteria: [.text(text)])
            guard let matches = result.all, !matches.isEmpty else { return [] }
            let newest = UIDSet(Array(matches.toArray().suffix(size)))
            return try await imap.fetchMessageInfosBulk(using: newest)
                .compactMap { MessageSummary(accountID: id, folder: folder, info: $0) }
        }
    }

    func unreadInInbox() async throws -> Int {
        try await run { try await $0.mailboxStatus("INBOX").unseenCount ?? 0 }
    }

    func message(_ summary: MessageSummary) async throws -> Message {
        try await run { imap in
            try await imap.selectMailbox(summary.folder)
            return try await imap.fetchMessage(from: summary.info)
        }
    }

    func setFlag(_ flag: Flag, to value: Bool, on messages: [MessageSummary]) async throws {
        try await run { imap in
            for (folder, group) in Dictionary(grouping: messages, by: \.folder) {
                try await imap.selectMailbox(folder)
                try await imap.store(flags: [flag], on: UIDSet(group.map(\.uid)), operation: value ? .add : .remove)
            }
        }
    }

    /// Moves messages to the folder with `role`; messages already in Trash are deleted for good.
    func move(_ messages: [MessageSummary], to role: Folder.Role) async throws {
        var destination = try await path(for: role)
        // Gmail has no Archive folder: moving to All Mail removes the Inbox label, which is how Gmail archives.
        if destination == nil, role == .archive { destination = try await path(for: .all) }
        guard let destination else {
            throw MailError(message: "\(account.email) has no \(role == .trash ? "Trash" : "Archive") folder.")
        }
        try await run { imap in
            for (folder, group) in Dictionary(grouping: messages, by: \.folder) {
                try await imap.selectMailbox(folder)
                let uids = UIDSet(group.map(\.uid))
                if folder != destination {
                    try await imap.move(messages: uids, to: destination)
                } else if role == .trash {
                    try await imap.store(flags: [.deleted], on: uids, operation: .add)
                    try await imap.expunge(messages: uids)
                }
            }
        }
    }

    func send(_ email: Email) async throws {
        let smtp = SMTPServer(
            host: account.smtpHost,
            port: account.smtpPort,
            transportSecurity: Self.security(host: account.smtpHost, port: account.smtpPort, implicitTLSPort: 465)
        )
        do {
            try await smtp.connect()
            if account.kind == .microsoft {
                try await smtp.authenticateXOAUTH2(email: account.login, accessToken: try await MicrosoftAuth.accessToken(for: account))
            } else {
                try await smtp.login(username: account.login, password: try password())
            }
            _ = try await smtp.sendEmail(email)
        } catch {
            try? await smtp.disconnect()
            throw error
        }
        try? await smtp.disconnect()
        if account.appendsSentCopy, let sent = try await path(for: .sent) {
            _ = try await run { try await $0.append(email: email, to: sent, flags: [.seen]) }
        }
    }

    func close() async {
        try? await server?.disconnect()
        server = nil
    }

    // MARK: - Connection

    private func path(for role: Folder.Role) async throws -> String? {
        if folderList.isEmpty { _ = try await folders() }
        return folderList.first { $0.role == role }?.path
    }

    private func run<T>(_ operation: @escaping (IMAPServer) async throws -> T) async throws -> T {
        let previous = queue
        let task = Task {
            await previous?.value
            return try await self.withConnection(operation)
        }
        queue = Task { _ = try? await task.value }
        return try await task.value
    }

    private func withConnection<T>(_ operation: (IMAPServer) async throws -> T) async throws -> T {
        do {
            return try await operation(try await connection())
        } catch let error where Self.isConnectionLoss(error) {
            // After sleep or a network change the old connection is dead; one fresh attempt.
            await close()
            return try await operation(try await connection())
        }
    }

    private func connection() async throws -> IMAPServer {
        if let server { return server }
        let imap = IMAPServer(
            host: account.imapHost,
            port: account.imapPort,
            transportSecurity: Self.security(host: account.imapHost, port: account.imapPort, implicitTLSPort: 993)
        )
        try await imap.connect()
        if account.kind == .microsoft {
            try await imap.authenticateXOAUTH2(email: account.login, accessToken: try await MicrosoftAuth.accessToken(for: account))
        } else {
            try await imap.login(username: account.login, password: try password())
        }
        server = imap
        return imap
    }

    private func password() throws -> String {
        guard let password = Keychain.secret(for: account) else {
            throw MailError(message: "No password saved for \(account.email).")
        }
        return password
    }

    /// TLS on every remote server, never a silent fallback to plain text; plain text only to this Mac,
    /// where a local bridge or test server listens.
    private static func security(host: String, port: Int, implicitTLSPort: Int) -> MailTransportSecurity {
        if port == implicitTLSPort { return .implicitTLS }
        return ["localhost", "127.0.0.1", "::1"].contains(host) ? .plainText : .startTLS
    }

    private static func isConnectionLoss(_ error: Error) -> Bool {
        switch error {
        case IMAPError.connectionFailed, IMAPError.timeout: true
        case is IMAPError, is MailError, is CancellationError: false
        default: true
        }
    }
}

struct MailError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}
