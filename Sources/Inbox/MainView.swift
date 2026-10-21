import SwiftUI

struct MainView: View {
    @Environment(MailStore.self) private var mail

    var body: some View {
        NavigationSplitView {
            Sidebar()
                .navigationSplitViewColumnWidth(min: 180, ideal: 220)
        } content: {
            MessageList()
                .navigationSplitViewColumnWidth(min: 300, ideal: 380)
        } detail: {
            if let message = mail.openMessage {
                MessageView(summary: message)
                    .id(message.id)
            } else {
                ContentUnavailableView(
                    mail.selection.isEmpty ? "No message selected" : "\(mail.selection.count) messages selected",
                    systemImage: "envelope"
                )
            }
        }
        .task { await mail.start() }
        .alert("Something went wrong", isPresented: Binding(get: { mail.error != nil }, set: { if !$0 { mail.error = nil } })) {
            Button("OK") {}
        } message: {
            Text(mail.error ?? "")
        }
    }
}

private struct Sidebar: View {
    @Environment(MailStore.self) private var mail
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        List(selection: Binding<Place?>(get: { mail.place }, set: { if let place = $0 { mail.go(to: place) } })) {
            Label("Inbox", systemImage: "tray")
                .badge(mail.unread.values.reduce(0, +))
                .tag(Place.unifiedInbox)
            ForEach(mail.accounts) { account in
                Section(account.email) {
                    ForEach(mail.folders[account.id] ?? []) { folder in
                        Label(folder.title, systemImage: folder.icon)
                            .padding(.leading, CGFloat(folder.depth) * 14)
                            .badge(folder.role == .inbox ? mail.unread[account.id] ?? 0 : 0)
                            .tag(Place.folder(folder))
                    }
                }
            }
        }
        .safeAreaInset(edge: .top) {
            Button { openWindow(value: Draft()) } label: {
                Label("Compose", systemImage: "pencil")
                    .font(.headline)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                    .background(Color.brandLight, in: .rect(cornerRadius: 14))
                    .foregroundStyle(Color.brandDark)
            }
            .buttonStyle(.plain)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding([.horizontal, .top], 10)
        }
    }
}
