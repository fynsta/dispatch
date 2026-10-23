// Mail in Spotlight for Dispatch, through Core Spotlight (see server/spotlight.js, which runs this). One command a run,
// its input as JSON on stdin and its answer as JSON on stdout; a refusal is { "error" } and exit status 1.
//
//   index { items: [{ id, domain, subject, from: { name, address }, to: [address], date, text }] } → {}
//   remove { ids }        → {}
//   forget { domains }    → {}, every item of those accounts
//   clear                 → {}
//   find { query }        → [id], the items whose subject has `query` in it, to check what Spotlight holds
//
// `id` is the dispatch: link that opens the message, which Spotlight hands Dispatch when a result is opened (main.js);
// `domain` is the account's ID. Core Spotlight files items under the bundle ID the program is signed with, so
// scripts/harden-mac.sh signs this as com.fynsta.dispatch, and Spotlight shows them as Dispatch's and opens Dispatch.

import CoreSpotlight
import Foundation
import UniformTypeIdentifiers

let index = CSSearchableIndex(name: "mail")

func answer(_ value: Any) -> Never {
  let data = try! JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
  FileHandle.standardOutput.write(data)
  exit(0)
}

func refuse(_ message: String) -> Never {
  let data = try! JSONSerialization.data(withJSONObject: ["error": message])
  FileHandle.standardOutput.write(data)
  exit(1)
}

/// Waits for Core Spotlight to finish, and answers {} or its error.
func done(_ start: (@escaping (Error?) -> Void) -> Void) -> Never {
  let finished = DispatchSemaphore(value: 0)
  var failure: Error?
  start { error in
    failure = error
    finished.signal()
  }
  finished.wait()
  if let failure { refuse(failure.localizedDescription) }
  answer([String: Any]())
}

let dates: ISO8601DateFormatter = {
  let format = ISO8601DateFormatter()
  format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return format
}()

func item(_ fields: [String: Any]) -> CSSearchableItem? {
  guard let id = fields["id"] as? String, let domain = fields["domain"] as? String else { return nil }
  let attributes = CSSearchableItemAttributeSet(contentType: UTType.emailMessage)
  let subject = fields["subject"] as? String ?? ""
  let from = fields["from"] as? [String: Any] ?? [:]
  let name = from["name"] as? String ?? ""
  let address = from["address"] as? String ?? ""
  attributes.title = subject
  attributes.subject = subject
  attributes.displayName = subject
  attributes.authorNames = [name.isEmpty ? address : name]
  attributes.authorEmailAddresses = address.isEmpty ? nil : [address]
  attributes.emailAddresses = ([address] + (fields["to"] as? [String] ?? [])).filter { !$0.isEmpty }
  attributes.recipientEmailAddresses = fields["to"] as? [String]
  if let text = fields["text"] as? String {
    attributes.textContent = text
    attributes.contentDescription = String(text.prefix(300))
  }
  if let date = (fields["date"] as? String).flatMap({ dates.date(from: $0) }) {
    attributes.contentCreationDate = date
    attributes.contentModificationDate = date
  }
  let item = CSSearchableItem(uniqueIdentifier: id, domainIdentifier: domain, attributeSet: attributes)
  // Until Dispatch says otherwise: a message is in Spotlight for as long as it is kept here.
  item.expirationDate = .distantFuture
  return item
}

let command = CommandLine.arguments.dropFirst().first ?? ""
let input = (try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile())) as? [String: Any] ?? [:]

switch command {
case "index":
  let items = (input["items"] as? [[String: Any]] ?? []).compactMap(item)
  done { index.indexSearchableItems(items, completionHandler: $0) }
case "remove":
  done { index.deleteSearchableItems(withIdentifiers: input["ids"] as? [String] ?? [], completionHandler: $0) }
case "forget":
  done { index.deleteSearchableItems(withDomainIdentifiers: input["domains"] as? [String] ?? [], completionHandler: $0) }
case "clear":
  done { index.deleteAllSearchableItems(completionHandler: $0) }
case "find":
  let text = (input["query"] as? String ?? "").replacingOccurrences(of: "\"", with: "")
  let context = CSSearchQueryContext()
  context.fetchAttributes = ["title"]
  let query = CSSearchQuery(queryString: "title == \"*\(text)*\"cd", queryContext: context)
  var ids: [String] = []
  let finished = DispatchSemaphore(value: 0)
  var failure: Error?
  query.foundItemsHandler = { items in ids += items.map(\.uniqueIdentifier) }
  query.completionHandler = { error in
    failure = error
    finished.signal()
  }
  query.start()
  finished.wait()
  if let failure { refuse(failure.localizedDescription) }
  answer(ids.sorted())
default:
  refuse("No such command: \(command)")
}
