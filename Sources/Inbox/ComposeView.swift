import SwiftUI
import UniformTypeIdentifiers

struct ComposeView: View {
    @Environment(MailStore.self) private var mail
    @Environment(\.dismiss) private var dismiss
    @State var draft: Draft
    @State private var showsBcc = false
    @State private var picksFiles = false
    @State private var isSending = false
    @State private var failure: String?

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Picker("From", selection: $draft.accountID) {
                    ForEach(mail.accounts) { Text("\($0.name) <\($0.email)>").tag(Optional($0.id)) }
                }
                TextField("To", text: $draft.to)
                TextField("Cc", text: $draft.cc)
                if showsBcc { TextField("Bcc", text: $draft.bcc) }
                TextField("Subject", text: $draft.subject)
            }
            .padding()
            Divider()
            TextEditor(text: $draft.body)
                .font(.body)
                .scrollContentBackground(.hidden)
                .padding(8)
            if !draft.attachments.isEmpty {
                ScrollView(.horizontal) {
                    HStack {
                        ForEach(draft.attachments, id: \.self) { url in
                            Button { draft.attachments.removeAll { $0 == url } } label: {
                                Label(url.lastPathComponent, systemImage: "xmark.circle")
                            }
                        }
                    }
                    .padding(8)
                }
            }
            Divider()
            HStack {
                Button("Send", action: send)
                    .keyboardShortcut(.return)
                    .buttonStyle(.borderedProminent)
                    .disabled(isSending)
                Button("Attach", systemImage: "paperclip") { picksFiles = true }
                Toggle("Bcc", isOn: $showsBcc)
                    .toggleStyle(.button)
                Spacer()
                if isSending { ProgressView().controlSize(.small) }
                Button("Discard", systemImage: "trash", role: .destructive) { dismiss() }
            }
            .padding()
        }
        .frame(minWidth: 520, minHeight: 420)
        .navigationTitle(draft.subject.isEmpty ? "New Message" : draft.subject)
        .fileImporter(isPresented: $picksFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { draft.attachments += urls }
        }
        .alert("Not sent", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK") {}
        } message: {
            Text(failure ?? "")
        }
        .onAppear {
            if draft.accountID == nil { draft.accountID = mail.accounts.first?.id }
        }
    }

    private func send() {
        isSending = true
        Task {
            defer { isSending = false }
            do {
                try await mail.send(draft)
                dismiss()
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}
