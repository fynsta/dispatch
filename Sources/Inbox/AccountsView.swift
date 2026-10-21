import SwiftUI

struct AccountsView: View {
    @Environment(MailStore.self) private var mail
    @State private var editing: Account?

    var body: some View {
        VStack(alignment: .leading) {
            List(mail.accounts) { account in
                HStack {
                    VStack(alignment: .leading) {
                        Text(account.email)
                        Text(account.kind.title)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Edit") { editing = account }
                    Button("Remove", role: .destructive) { Task { await mail.remove(account) } }
                }
            }
            Menu("Add Account") {
                ForEach(AccountKind.allCases) { kind in
                    Button(kind.title) { editing = Account(kind: kind) }
                }
            }
            .fixedSize()
        }
        .padding()
        .frame(width: 520, height: 640)
        .sheet(item: $editing) { AccountForm(account: $0) }
    }
}

private struct AccountForm: View {
    @Environment(MailStore.self) private var mail
    @Environment(\.dismiss) private var dismiss
    @State var account: Account
    @State private var password = ""
    @State private var status: String?
    @State private var isWorking = false

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section(account.kind.title) {
                    TextField("Name", text: $account.name, prompt: Text("Shown to recipients"))
                    TextField("Email", text: $account.email)
                }
                Section("Servers") {
                    TextField("IMAP server", text: $account.imapHost)
                    TextField("IMAP port", value: $account.imapPort, format: .number.grouping(.never))
                    TextField("SMTP server", text: $account.smtpHost)
                    TextField("SMTP port", value: $account.smtpPort, format: .number.grouping(.never))
                    TextField("Username", text: $account.username, prompt: Text("Same as email"))
                }
                Section("Sign-in") { signIn }
                if let status {
                    Text(status).foregroundStyle(.secondary)
                }
            }
            .formStyle(.grouped)
            HStack {
                Spacer()
                Button("Cancel", role: .cancel, action: cancel)
                Button(account.kind == .microsoft ? "Sign In and Save" : "Save") { Task { await save() } }
                    .keyboardShortcut(.defaultAction)
                    .disabled(isWorking || account.email.isEmpty)
            }
            .padding()
        }
        .frame(width: 480, height: 600)
    }

    @ViewBuilder private var signIn: some View {
        switch account.kind {
        case .microsoft:
            TextField("Application (client) ID", text: $account.microsoftClientID)
            TextField("Tenant", text: $account.microsoftTenant)
            Text("Register an app in Microsoft Entra with the redirect URI \(MicrosoftAuth.callbackScheme)://oauth. The README lists the steps.")
                .font(.caption)
                .foregroundStyle(.secondary)
        case .gmail:
            SecureField("App password", text: $password, prompt: Text(isSaved ? "Unchanged" : ""))
            Link("Create an app password", destination: URL(string: "https://myaccount.google.com/apppasswords")!)
                .font(.caption)
        case .other:
            SecureField("Password", text: $password, prompt: Text(isSaved ? "Unchanged" : ""))
        }
    }

    private var isSaved: Bool { mail.account(account.id) != nil }

    /// Stores the credentials and keeps the account only once it can log in.
    private func save() async {
        isWorking = true
        defer { isWorking = false }
        let client = MailClient(account: account)
        do {
            if account.kind == .microsoft {
                try await MicrosoftAuth.signIn(account)
            } else if !password.isEmpty {
                try Keychain.setSecret(password, for: account)
            }
            status = "Connecting…"
            _ = try await client.folders()
            await client.close()
            let account = account
            Task { await mail.save(account) }
            dismiss()
        } catch {
            await client.close()
            status = error.localizedDescription
        }
    }

    private func cancel() {
        if !isSaved { Keychain.deleteSecret(for: account) }
        dismiss()
    }
}
