import SwiftUI

@main
struct InboxApp: App {
    @State private var mail = MailStore()

    var body: some Scene {
        WindowGroup("Inbox", id: "main") {
            MainView()
                .environment(mail)
                .frame(minWidth: 900, minHeight: 500)
        }
        .commands {
            CommandGroup(replacing: .newItem) { NewMessageButton() }
        }

        WindowGroup("New Message", for: Draft.self) { $draft in
            ComposeView(draft: draft ?? Draft())
                .environment(mail)
        }
        .defaultSize(width: 640, height: 560)

        Settings {
            AccountsView()
                .environment(mail)
        }
    }
}

private struct NewMessageButton: View {
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Button("New Message") { openWindow(value: Draft()) }
            .keyboardShortcut("n")
    }
}

extension Color {
    static let brandDark = Color(red: 0, green: 3 / 255, blue: 35 / 255)
    static let brandLight = Color(red: 166 / 255, green: 221 / 255, blue: 1)
}
