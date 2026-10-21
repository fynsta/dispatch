import Foundation
import SwiftMail

struct Folder: Hashable, Identifiable {
    enum Role: Int {
        case inbox, flagged, sent, drafts, archive, all, junk, trash
    }

    let accountID: UUID
    let path: String
    let delimiter: String?
    let role: Role?

    var id: String { "\(accountID)/\(path)" }

    var depth: Int {
        guard let delimiter, role == nil, !delimiter.isEmpty else { return 0 }
        return path.components(separatedBy: delimiter).count - (path.hasPrefix("[Gmail]") ? 2 : 1)
    }

    var title: String {
        switch role {
        case .inbox: "Inbox"
        case .flagged: "Starred"
        case .sent: "Sent"
        case .drafts: "Drafts"
        case .archive: "Archive"
        case .all: "All Mail"
        case .junk: "Spam"
        case .trash: "Trash"
        case nil: delimiter.flatMap { path.components(separatedBy: $0).last } ?? path
        }
    }

    var icon: String {
        switch role {
        case .inbox: "tray"
        case .flagged: "star"
        case .sent: "paperplane"
        case .drafts: "doc"
        case .archive: "archivebox"
        case .all: "tray.2"
        case .junk: "xmark.bin"
        case .trash: "trash"
        case nil: "folder"
        }
    }

    /// The account's selectable folders, standard ones first, each with its role from the server's
    /// special-use flags or, on servers that set none, from its name.
    static func folders(_ infos: [Mailbox.Info], accountID: UUID) -> [Folder] {
        let selectable = infos.filter(\.isSelectable)
        let flagged = selectable.contains { roleFromAttributes($0.attributes) != nil }
        return selectable
            .map { info in
                let role: Role? = info.name.uppercased() == "INBOX" ? .inbox
                    : flagged ? roleFromAttributes(info.attributes) : roleFromName(info.name)
                return Folder(accountID: accountID, path: info.name, delimiter: info.hierarchyDelimiter, role: role)
            }
            .sorted { ($0.role?.rawValue ?? .max, $0.path) < ($1.role?.rawValue ?? .max, $1.path) }
    }

    private static func roleFromAttributes(_ attributes: Mailbox.Info.Attributes) -> Role? {
        let roles: [(Mailbox.Info.Attributes, Role)] = [
            (.inbox, .inbox), (.flagged, .flagged), (.sent, .sent), (.drafts, .drafts),
            (.archive, .archive), (.all, .all), (.junk, .junk), (.trash, .trash),
        ]
        return roles.first { attributes.contains($0.0) }?.1
    }

    private static func roleFromName(_ path: String) -> Role? {
        let name = path.lowercased()
        let names: [(Role, [String])] = [
            (.trash, ["trash", "deleted", "papierkorb", "gelöscht"]),
            (.sent, ["sent", "gesendet"]),
            (.drafts, ["draft", "entwürfe"]),
            (.junk, ["junk", "spam"]),
            (.archive, ["archiv"]),
        ]
        return names.first { $0.1.contains { name.contains($0) } }?.0
    }
}
