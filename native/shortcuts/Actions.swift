// Dispatch's actions in Shortcuts: an App Intents extension inside Dispatch.app (Contents/Extensions), built by
// scripts/build-shortcuts.sh. As dispatch: links do, they open something or read; none of them sends, moves or deletes
// mail. How they reach Dispatch is in Dispatch.swift.

import AppIntents
import ExtensionFoundation
import Foundation

@main
struct DispatchActions: AppIntentsExtension {}

// MARK: Opening

struct NewMessage: AppIntent {
  static let title: LocalizedStringResource = "New Message"
  static let description = IntentDescription("Opens a new message in Dispatch, filled in. It waits there for you to send it.")

  @Parameter(title: "To") var to: [String]?
  @Parameter(title: "Cc") var cc: [String]?
  @Parameter(title: "Bcc") var bcc: [String]?
  @Parameter(title: "Subject") var subject: String?
  @Parameter(title: "Body", inputOptions: String.IntentInputOptions(multiline: true)) var body: String?
  @Parameter(title: "From") var from: Account?

  static var parameterSummary: some ParameterSummary {
    Summary("New message to \(\.$to)") {
      \.$subject
      \.$body
      \.$cc
      \.$bcc
      \.$from
    }
  }

  func perform() async throws -> some IntentResult {
    let list = { (people: [String]?) in people?.joined(separator: ",") }
    try await Dispatch.open("compose", ["to": list(to), "cc": list(cc), "bcc": list(bcc), "subject": subject, "body": body, "from": from?.id])
    return .result()
  }
}

struct SearchMail: AppIntent {
  static let title: LocalizedStringResource = "Search Mail"
  static let description = IntentDescription("Shows what a search finds in Dispatch, in Gmail's words, such as from:anna has:attachment.")

  @Parameter(title: "Search") var query: String
  @Parameter(title: "Account") var account: Account?

  static var parameterSummary: some ParameterSummary {
    Summary("Search mail for \(\.$query)") { \.$account }
  }

  func perform() async throws -> some IntentResult {
    try await Dispatch.open("search", ["q": query, "account": account?.id])
    return .result()
  }
}

struct OpenFolder: AppIntent {
  static let title: LocalizedStringResource = "Open Folder"
  static let description = IntentDescription("Shows a folder in Dispatch, by its name or its role, such as Sent or Done; without one, the inbox.")

  @Parameter(title: "Folder") var folder: String?
  @Parameter(title: "Account") var account: Account?

  static var parameterSummary: some ParameterSummary {
    Summary("Open \(\.$folder)") { \.$account }
  }

  func perform() async throws -> some IntentResult {
    try await Dispatch.open("open", ["folder": folder, "account": account?.id])
    return .result()
  }
}

struct OpenMessage: AppIntent {
  static let title: LocalizedStringResource = "Open Message"
  static let description = IntentDescription("Opens a message's conversation in Dispatch.")

  @Parameter(title: "Message") var message: Message

  static var parameterSummary: some ParameterSummary {
    Summary("Open \(\.$message)")
  }

  func perform() async throws -> some IntentResult {
    try await Dispatch.open(message.link)
    return .result()
  }
}

// MARK: Reading

struct GetUnreadCount: AppIntent {
  static let title: LocalizedStringResource = "Get Unread Count"
  static let description = IntentDescription("How many unread messages the inboxes have, as the Dock's count says, or one account's.")

  @Parameter(title: "Account") var account: Account?

  static var parameterSummary: some ParameterSummary {
    Summary("Get the unread count of \(\.$account)")
  }

  func perform() async throws -> some IntentResult & ReturnsValue<Int> {
    let unread: Unread = try await Dispatch.ask("unread", ["account": account?.id])
    return .result(value: unread.unread)
  }

  private struct Unread: Decodable { let unread: Int }
}

struct FindMessages: AppIntent {
  static let title: LocalizedStringResource = "Find Messages"
  static let description = IntentDescription("The messages a search finds in Dispatch, newest first, in Gmail's words, such as is:unread from:anna.")

  @Parameter(title: "Search") var query: String
  @Parameter(title: "Account") var account: Account?
  @Parameter(title: "Limit", default: 10, inclusiveRange: (1, 100)) var limit: Int

  static var parameterSummary: some ParameterSummary {
    Summary("Find messages matching \(\.$query)") {
      \.$account
      \.$limit
    }
  }

  func perform() async throws -> some IntentResult & ReturnsValue<[Message]> {
    let found: Found = try await Dispatch.ask("find", ["q": query, "account": account?.id, "limit": String(limit)])
    return .result(value: found.messages)
  }
}

struct Found: Decodable { let messages: [Message] }

// MARK: What they take and give

struct Account: AppEntity, Decodable {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Account"
  static let defaultQuery = AccountQuery()

  /// The address, which dispatch: links and the server take.
  let id: String
  @Property(title: "Name") var name: String

  var displayRepresentation: DisplayRepresentation {
    name.isEmpty || name == id ? DisplayRepresentation(title: "\(id)") : DisplayRepresentation(title: "\(name)", subtitle: "\(id)")
  }

  init(from decoder: Decoder) throws {
    let fields = try decoder.container(keyedBy: Keys.self)
    id = try fields.decode(String.self, forKey: .id)
    name = try fields.decodeIfPresent(String.self, forKey: .name) ?? ""
  }

  private enum Keys: String, CodingKey { case id, name }
}

struct AccountQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [Account] {
    try await suggestedEntities().filter { identifiers.contains($0.id) }
  }

  func suggestedEntities() async throws -> [Account] {
    let accounts: Accounts = try await Dispatch.ask("accounts")
    return accounts.accounts
  }

  private struct Accounts: Decodable { let accounts: [Account] }
}

struct Message: AppEntity, Decodable {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Message"
  static let defaultQuery = MessageQuery()

  /// Its dispatch: link, which opens its conversation.
  let id: String
  @Property(title: "Subject") var subject: String
  @Property(title: "From") var from: String
  @Property(title: "Sender's Address") var address: String
  @Property(title: "To") var to: [String]
  @Property(title: "Date") var date: Date
  @Property(title: "Preview") var preview: String
  @Property(title: "Is Unread") var unread: Bool
  @Property(title: "Is Starred") var starred: Bool
  @Property(title: "Account") var account: String
  @Property(title: "Message-ID") var messageId: String

  var link: URL { URL(string: id)! }

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(subject.isEmpty ? "(no subject)" : subject)", subtitle: "\(from)")
  }

  init(from decoder: Decoder) throws {
    let fields = try decoder.container(keyedBy: Keys.self)
    id = try fields.decode(String.self, forKey: .link)
    subject = try fields.decode(String.self, forKey: .subject)
    from = try fields.decode(String.self, forKey: .from)
    address = try fields.decode(String.self, forKey: .address)
    to = try fields.decode([String].self, forKey: .to)
    date = try fields.decode(Date.self, forKey: .date)
    preview = try fields.decode(String.self, forKey: .preview)
    unread = try fields.decode(Bool.self, forKey: .unread)
    starred = try fields.decode(Bool.self, forKey: .starred)
    account = try fields.decode(String.self, forKey: .account)
    messageId = try fields.decode(String.self, forKey: .messageId)
  }

  private enum Keys: String, CodingKey { case link, subject, from, address, to, date, preview, unread, starred, account, messageId }
}

/// A message passed from one action to the next is found again by its link, which names its Message-ID and account.
struct MessageQuery: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [Message] {
    var found: [Message] = []
    for link in identifiers {
      let fields = URLComponents(string: link)?.queryItems ?? []
      let field = { (name: String) in fields.first { $0.name == name }?.value }
      guard let id = field("id") else { continue }
      let answer: Found = try await Dispatch.ask("find", ["q": "rfc822msgid:\(id)", "account": field("account"), "limit": "1"])
      found += answer.messages
    }
    return found
  }
}
