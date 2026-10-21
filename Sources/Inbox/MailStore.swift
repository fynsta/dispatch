import AppKit
import Observation
import SwiftMail

enum Place: Hashable {
    case unifiedInbox
    case folder(Folder)
}

@MainActor @Observable
final class MailStore {
    private(set) var accounts: [Account]
    private(set) var folders: [UUID: [Folder]] = [:]
    private(set) var unread: [UUID: Int] = [:]
    private(set) var place = Place.unifiedInbox
    private(set) var messages: [MessageSummary] = []
    private(set) var isLoading = false
    var selection: Set<MessageSummary.ID> = []
    var query = ""
    var error: String?

    private var clients: [UUID: MailClient] = [:]
    private var olderEnds: [UUID: Int] = [:]
    private var bodies: [MessageSummary.ID: Message] = [:]
    private var loadID = UUID()

    private static let accountsFile = URL.applicationSupportDirectory.appending(path: "Inbox/accounts.json")

    init() {
        accounts = (try? JSONDecoder().decode([Account].self, from: Data(contentsOf: Self.accountsFile))) ?? []
    }

    var openMessage: MessageSummary? {
        selection.count == 1 ? messages.first { selection.contains($0.id) } : nil
    }

    var selectedMessages: [MessageSummary] { messages.filter { selection.contains($0.id) } }

    var title: String {
        switch place {
        case .unifiedInbox: "Inbox"
        case .folder(let folder): folder.title
        }
    }

    func account(_ id: UUID) -> Account? { accounts.first { $0.id == id } }

    // MARK: - Loading

    /// Loads folders and messages, then refreshes every two minutes while the window is open.
    func start() async {
        while !Task.isCancelled {
            await loadFolders()
            await reload()
            try? await Task.sleep(for: .seconds(120))
        }
    }

    func go(to place: Place) {
        guard place != self.place else { return }
        self.place = place
        selection = []
        messages = []
        query = ""
        Task { await reload() }
    }

    func reload() async {
        let id = UUID()
        loadID = id
        isLoading = true
        defer { if loadID == id { isLoading = false } }
        async let counts: Void = refreshUnread()
        let query = query
        let results = await fetchEach { client, folder in
            query.isEmpty
                ? try await client.page(folder)
                : MailClient.Page(messages: try await client.search(query, in: folder), olderEnd: nil)
        }
        await counts
        guard loadID == id else { return }
        olderEnds = results.compactMapValues(\.olderEnd)
        messages = results.values.flatMap(\.messages).sorted(by: MessageSummary.newestFirst)
        selection = selection.filter { id in messages.contains { $0.id == id } }
    }

    func loadMore() async {
        guard !isLoading, !olderEnds.isEmpty else { return }
        let id = loadID
        let ends = olderEnds
        olderEnds = [:]
        let results = await fetchEach(Set(ends.keys)) { client, folder in
            try await client.page(folder, endingAt: ends[client.account.id])
        }
        guard loadID == id else { return }
        olderEnds = results.compactMapValues(\.olderEnd)
        messages = (messages + results.values.flatMap(\.messages)).sorted(by: MessageSummary.newestFirst)
    }

    /// Runs `fetch` on each account's folder at the current place; a failing account reports its error and leaves the others shown.
    private func fetchEach(
        _ only: Set<UUID>? = nil,
        _ fetch: @escaping (MailClient, String) async throws -> MailClient.Page
    ) async -> [UUID: MailClient.Page] {
        let sources: [(Account, String)] = switch place {
        case .unifiedInbox: accounts.map { ($0, "INBOX") }
        case .folder(let folder): account(folder.accountID).map { [($0, folder.path)] } ?? []
        }
        let clients = sources.filter { only?.contains($0.0.id) ?? true }.map { (client(for: $0.0), $0.1) }
        var pages: [UUID: MailClient.Page] = [:]
        await withTaskGroup(of: (UUID, Result<MailClient.Page, Error>).self) { group in
            for (client, folder) in clients {
                group.addTask {
                    do { return (client.account.id, .success(try await fetch(client, folder))) }
                    catch { return (client.account.id, .failure(error)) }
                }
            }
            for await (id, result) in group {
                switch result {
                case .success(let page): pages[id] = page
                case .failure(let error): report(error, account: id)
                }
            }
        }
        return pages
    }

    private func loadFolders() async {
        for account in accounts {
            do { folders[account.id] = try await client(for: account).folders() }
            catch { report(error, account: account.id) }
        }
    }

    private func refreshUnread() async {
        for account in accounts {
            unread[account.id] = try? await client(for: account).unreadInInbox()
        }
        updateBadge()
    }

    private func updateBadge() {
        let total = unread.values.reduce(0, +)
        NSApp.dockTile.badgeLabel = total > 0 ? "\(total)" : nil
    }

    // MARK: - Messages

    func body(of summary: MessageSummary) async throws -> Message {
        let message: Message
        if let cached = bodies[summary.id] {
            message = cached
        } else {
            message = try await client(for: summary.accountID).message(summary)
            bodies[summary.id] = message
        }
        // Opening marks read, also a message marked unread after it was first opened.
        if let current = messages.first(where: { $0.id == summary.id }), !current.isSeen {
            await update([current], flag: .seen, to: true) { $0.isSeen = true }
            if summary.folder == "INBOX" { unread[summary.accountID, default: 1] -= 1 }
            updateBadge()
        }
        return message
    }

    func draft(_ kind: Draft.Kind, to summary: MessageSummary) async -> Draft? {
        guard let account = self.account(summary.accountID) else { return nil }
        do { return Draft(kind, to: try await body(of: summary), account: account) }
        catch { report(error, account: account.id); return nil }
    }

    func setSeen(_ seen: Bool, _ list: [MessageSummary]) async {
        await update(list, flag: .seen, to: seen) { $0.isSeen = seen }
        await refreshUnread()
    }

    func toggleStar(_ list: [MessageSummary]) async {
        let starred = !list.allSatisfy(\.isFlagged)
        await update(list, flag: .flagged, to: starred) { $0.isFlagged = starred }
    }

    func archive(_ list: [MessageSummary]) async { await move(list, to: .archive) }

    func trash(_ list: [MessageSummary]) async { await move(list, to: .trash) }

    func selectNeighbour(_ offset: Int) {
        let current = messages.lastIndex { selection.contains($0.id) }
        let index = current.map { $0 + offset } ?? 0
        guard messages.indices.contains(index) else { return }
        selection = [messages[index].id]
    }

    private func update(_ list: [MessageSummary], flag: Flag, to value: Bool, _ change: (inout MessageSummary) -> Void) async {
        for index in messages.indices where list.contains(where: { $0.id == messages[index].id }) {
            change(&messages[index])
        }
        for (accountID, group) in Dictionary(grouping: list, by: \.accountID) {
            do { try await client(for: accountID).setFlag(flag, to: value, on: group) }
            catch { report(error, account: accountID) }
        }
    }

    /// Takes the messages off the list at once, as Gmail does, and selects the next one.
    private func move(_ list: [MessageSummary], to role: Folder.Role) async {
        let ids = Set(list.map(\.id))
        let next = messages.lastIndex { ids.contains($0.id) }.flatMap { last in
            messages[(last + 1)...].first { !ids.contains($0.id) } ?? messages[..<last].last { !ids.contains($0.id) }
        }
        messages.removeAll { ids.contains($0.id) }
        selection = next.map { [$0.id] } ?? []
        for (accountID, group) in Dictionary(grouping: list, by: \.accountID) {
            do { try await client(for: accountID).move(group, to: role) }
            catch { report(error, account: accountID); await reload() }
        }
        await refreshUnread()
    }

    func send(_ draft: Draft) async throws {
        guard let account = draft.accountID.flatMap(self.account) else { throw MailError(message: "Choose an account to send from.") }
        try await client(for: account).send(try draft.email(from: account))
    }

    // MARK: - Accounts

    func save(_ account: Account) async {
        if let index = accounts.firstIndex(where: { $0.id == account.id }) {
            accounts[index] = account
        } else {
            accounts.append(account)
        }
        await resetClient(account.id)
        persist()
        await loadFolders()
        await reload()
    }

    func remove(_ account: Account) async {
        accounts.removeAll { $0.id == account.id }
        folders[account.id] = nil
        unread[account.id] = nil
        Keychain.deleteSecret(for: account)
        await resetClient(account.id)
        persist()
        if case .folder(let folder) = place, folder.accountID == account.id { place = .unifiedInbox }
        await reload()
    }

    private func persist() {
        do {
            try FileManager.default.createDirectory(at: Self.accountsFile.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(accounts).write(to: Self.accountsFile)
        } catch {
            self.error = "Could not save accounts: \(error.localizedDescription)"
        }
    }

    private func client(for account: Account) -> MailClient {
        if let client = clients[account.id] { return client }
        let client = MailClient(account: account)
        clients[account.id] = client
        return client
    }

    private func client(for id: UUID) throws -> MailClient {
        guard let account = self.account(id) else { throw MailError(message: "The account was removed.") }
        return client(for: account)
    }

    private func resetClient(_ id: UUID) async {
        await clients.removeValue(forKey: id)?.close()
        bodies = bodies.filter { !$0.key.hasPrefix(id.uuidString) }
    }

    private func report(_ error: Error, account id: UUID) {
        self.error = "\(account(id)?.email ?? "Mail"): \(error.localizedDescription)"
    }
}
