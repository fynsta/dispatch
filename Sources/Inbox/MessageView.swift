import SwiftMail
import SwiftUI
import WebKit

struct MessageView: View {
    @Environment(MailStore.self) private var mail
    @Environment(\.openWindow) private var openWindow
    let summary: MessageSummary
    @State private var message: Message?
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
                .padding()
            Divider()
            if let message {
                HTMLView(html: message.displayHTML)
                if !message.attachments.isEmpty { attachments(message) }
            } else if let failure {
                ContentUnavailableView("Could not load the message", systemImage: "exclamationmark.triangle", description: Text(failure))
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task {
            do { message = try await mail.body(of: summary) } catch { failure = error.localizedDescription }
        }
        .toolbar {
            ToolbarItemGroup {
                Button("Reply", systemImage: "arrowshape.turn.up.left") { compose(.reply) }
                Button("Reply All", systemImage: "arrowshape.turn.up.left.2") { compose(.replyAll) }
                Button("Forward", systemImage: "arrowshape.turn.up.right") { compose(.forward) }
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(summary.subject)
                .font(.custom("Montserrat", size: 16).bold())
            HStack(alignment: .firstTextBaseline) {
                Text(summary.info.from ?? "")
                    .fontWeight(.semibold)
                Spacer()
                Text(summary.date.formatted(date: .abbreviated, time: .shortened))
                    .foregroundStyle(.secondary)
            }
            Text("to " + (summary.info.to + summary.info.cc).joined(separator: ", "))
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(2)
        }
        .textSelection(.enabled)
    }

    private func attachments(_ message: Message) -> some View {
        ScrollView(.horizontal) {
            HStack {
                ForEach(Array(message.attachments.enumerated()), id: \.offset) { _, part in
                    Button { open(part) } label: { Label(part.suggestedFilename, systemImage: "paperclip") }
                }
            }
            .padding()
        }
        .background(.bar)
    }

    private func compose(_ kind: Draft.Kind) {
        Task {
            if let draft = await mail.draft(kind, to: summary) { openWindow(value: draft) }
        }
    }

    /// Saves the attachment to Downloads, as a browser would, and opens it.
    private func open(_ part: MessagePart) {
        guard let data = part.decodedData() else { return }
        let name = part.suggestedFilename as NSString
        let suffix = name.pathExtension.isEmpty ? "" : ".\(name.pathExtension)"
        var url = URL.downloadsDirectory.appending(path: part.suggestedFilename)
        var copy = 1
        while FileManager.default.fileExists(atPath: url.path) {
            copy += 1
            url = URL.downloadsDirectory.appending(path: "\(name.deletingPathExtension) \(copy)\(suffix)")
        }
        do {
            try data.write(to: url)
            NSWorkspace.shared.open(url)
        } catch {
            mail.error = error.localizedDescription
        }
    }
}

extension Message {
    /// The body as one page: the HTML part with its inline images embedded, or the text part with its links clickable.
    var displayHTML: String {
        guard var html = htmlBody else {
            return "<pre style=\"white-space: pre-wrap; font: 13px -apple-system, sans-serif\">\(Self.linkified(textBody ?? ""))</pre>"
        }
        for part in cids {
            guard let id = part.contentId?.trimmingCharacters(in: CharacterSet(charactersIn: "<>")), let data = part.decodedData() else { continue }
            html = html.replacingOccurrences(of: "cid:\(id)", with: "data:\(part.contentType);base64,\(data.base64EncodedString())")
        }
        return html
    }

    private static func linkified(_ text: String) -> String {
        var html = text
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let detector = try! NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
        for match in detector.matches(in: html, range: NSRange(html.startIndex..., in: html)).reversed() {
            guard let range = Range(match.range, in: html), let url = match.url else { continue }
            html.replaceSubrange(range, with: "<a href=\"\(url.absoluteString)\">\(html[range])</a>")
        }
        return html
    }
}

/// Renders a message's HTML with JavaScript off; links open in the browser.
private struct HTMLView: NSViewRepresentable {
    let html: String

    func makeNSView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        guard context.coordinator.html != html else { return }
        context.coordinator.html = html
        view.loadHTMLString(html, baseURL: nil)
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var html: String?

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard action.navigationType == .linkActivated, let url = action.request.url else { return .allow }
            NSWorkspace.shared.open(url)
            return .cancel
        }
    }
}
