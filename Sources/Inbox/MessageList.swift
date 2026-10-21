import SwiftUI

struct MessageList: View {
    @Environment(MailStore.self) private var mail
    @Environment(\.openWindow) private var openWindow
    @FocusState private var isSearching: Bool

    var body: some View {
        @Bindable var mail = mail
        List(selection: $mail.selection) {
            ForEach(mail.messages) { message in
                MessageRow(message: message, account: showsAccounts ? mail.account(message.accountID)?.email : nil)
                    .onAppear {
                        if message.id == mail.messages.last?.id { Task { await mail.loadMore() } }
                    }
            }
        }
        .contextMenu(forSelectionType: MessageSummary.ID.self) { ids in
            let list = mail.messages.filter { ids.contains($0.id) }
            Button("Archive") { Task { await mail.archive(list) } }
            Button("Delete") { Task { await mail.trash(list) } }
            Divider()
            Button("Mark as Read") { Task { await mail.setSeen(true, list) } }
            Button("Mark as Unread") { Task { await mail.setSeen(false, list) } }
            Button("Star") { Task { await mail.toggleStar(list) } }
        }
        .onKeyPress(characters: CharacterSet(charactersIn: "jkcesU#raf/")) { press in
            shortcut(press.characters) ? .handled : .ignored
        }
        .searchable(text: $mail.query, placement: .toolbar, prompt: "Search mail")
        .searchFocused($isSearching)
        .onSubmit(of: .search) { Task { await mail.reload() } }
        .onChange(of: mail.query) { _, query in
            if query.isEmpty { Task { await mail.reload() } }
        }
        .navigationTitle(mail.title)
        .toolbar {
            ToolbarItemGroup {
                Button("Archive", systemImage: "archivebox") { Task { await mail.archive(mail.selectedMessages) } }
                    .disabled(mail.selection.isEmpty)
                Button("Delete", systemImage: "trash") { Task { await mail.trash(mail.selectedMessages) } }
                    .disabled(mail.selection.isEmpty)
                Button("Mark as Unread", systemImage: "envelope.badge") { Task { await mail.setSeen(false, mail.selectedMessages) } }
                    .disabled(mail.selection.isEmpty)
                Button("Refresh", systemImage: "arrow.clockwise") { Task { await mail.reload() } }
                    .keyboardShortcut("r")
            }
        }
        .overlay { emptyState }
    }

    private var showsAccounts: Bool { mail.place == .unifiedInbox && mail.accounts.count > 1 }

    @ViewBuilder private var emptyState: some View {
        if mail.accounts.isEmpty {
            ContentUnavailableView {
                Label("No accounts", systemImage: "person.crop.circle.badge.plus")
            } description: {
                Text("Add your mail accounts in Settings.")
            } actions: {
                SettingsLink { Text("Open Settings") }
            }
        } else if mail.messages.isEmpty {
            if mail.isLoading {
                ProgressView()
            } else {
                ContentUnavailableView(mail.query.isEmpty ? "No messages" : "No results", systemImage: "tray")
            }
        }
    }

    /// Gmail's keys: j/k next and previous, / search, c compose, e archive, # delete, s star, U unread, r/a/f reply, reply all, forward.
    private func shortcut(_ key: String) -> Bool {
        let selected = mail.selectedMessages
        switch key {
        case "j": mail.selectNeighbour(1)
        case "k": mail.selectNeighbour(-1)
        case "/": isSearching = true
        case "c": openWindow(value: Draft())
        case "e" where !selected.isEmpty: Task { await mail.archive(selected) }
        case "#" where !selected.isEmpty: Task { await mail.trash(selected) }
        case "s" where !selected.isEmpty: Task { await mail.toggleStar(selected) }
        case "U" where !selected.isEmpty: Task { await mail.setSeen(false, selected) }
        case "r", "a", "f":
            guard let message = mail.openMessage else { return false }
            let kind: Draft.Kind = key == "r" ? .reply : key == "a" ? .replyAll : .forward
            Task { if let draft = await mail.draft(kind, to: message) { openWindow(value: draft) } }
        default: return false
        }
        return true
    }
}

private struct MessageRow: View {
    @Environment(MailStore.self) private var mail
    let message: MessageSummary
    let account: String?

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(message.sender)
                        .fontWeight(message.isSeen ? .regular : .bold)
                        .lineLimit(1)
                    Spacer()
                    Text(message.date.listLabel)
                        .font(.caption)
                        .fontWeight(message.isSeen ? .regular : .bold)
                        .foregroundStyle(.secondary)
                }
                Text(message.subject)
                    .fontWeight(message.isSeen ? .regular : .semibold)
                    .foregroundStyle(message.isSeen ? Color.secondary : Color.primary)
                    .lineLimit(1)
                if let account {
                    Text(account).font(.caption2).foregroundStyle(.tertiary)
                }
            }
            Button { Task { await mail.toggleStar([message]) } } label: {
                Image(systemName: message.isFlagged ? "star.fill" : "star")
                    .foregroundStyle(message.isFlagged ? Color.yellow : Color.secondary)
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 4)
    }
}
