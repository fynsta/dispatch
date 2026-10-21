import Foundation
import SwiftMail

/// A message as the list shows it: envelope and flags, no body.
struct MessageSummary: Identifiable, Hashable {
    let accountID: UUID
    let folder: String
    let info: MessageInfo
    let uid: UID
    var isSeen: Bool
    var isFlagged: Bool

    init?(accountID: UUID, folder: String, info: MessageInfo) {
        guard let uid = info.uid else { return nil }
        self.accountID = accountID
        self.folder = folder
        self.info = info
        self.uid = uid
        isSeen = info.flags.contains(.seen)
        isFlagged = info.flags.contains(.flagged)
    }

    var id: String { "\(accountID)/\(folder)/\(uid.value)" }

    var sender: String {
        guard let address = info.fromAddresses.mailboxes.first else { return "(no sender)" }
        return address.name.flatMap { $0.isEmpty ? nil : $0 } ?? address.address
    }

    var subject: String { info.subject.flatMap { $0.isEmpty ? nil : $0 } ?? "(no subject)" }

    var date: Date { info.date ?? info.internalDate ?? .distantPast }

    /// Newest first; messages sent in the same second keep their arrival order.
    static func newestFirst(_ a: MessageSummary, _ b: MessageSummary) -> Bool {
        (a.date, a.uid.value) > (b.date, b.uid.value)
    }

    static func == (a: MessageSummary, b: MessageSummary) -> Bool {
        a.id == b.id && a.isSeen == b.isSeen && a.isFlagged == b.isFlagged
    }

    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

extension Date {
    /// Time for today, day and month for this year, the full date before.
    var listLabel: String {
        if Calendar.current.isDateInToday(self) { return formatted(date: .omitted, time: .shortened) }
        if Calendar.current.isDate(self, equalTo: .now, toGranularity: .year) { return formatted(.dateTime.day().month(.abbreviated)) }
        return formatted(date: .numeric, time: .omitted)
    }
}
