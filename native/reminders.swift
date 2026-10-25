// Apple's Reminders for Dispatch, through EventKit (see server/tasks/reminders.js, which runs this): the lists this Mac's
// Reminders has, iCloud's among them, and their reminders, to read and write. One command a run, its input as JSON on
// stdin and its answer as JSON on stdout; a refusal is { "error", "code" } and exit status 1. `watch` runs on, saying
// "changed" on a line whenever Reminders changes, until stdin closes.
//
//   status              → { access }: "full", "denied", "restricted", "writeOnly" or "notDetermined"; asks nothing
//   access              → { access }, once macOS has asked the user, the first time
//   lists               → [{ remote, name, color, writable }]
//   reminders { list, since } → [{ remote, title, notes, due, important, done, created, remind, repeat, url }], those
//                         not done and those done since `since`
//   create { list, fields } → { remote }
//   update { remote, patch } → {}
//   remove { remote }   → {}
//
// `due` is a day (YYYY-MM-DD) or an instant (ISO, UTC); `remind` an instant; `repeat` an RRULE: its FREQ, INTERVAL,
// BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS and WKST, and its UNTIL or COUNT.

import EventKit
import Foundation

let store = EKEventStore()

func answer(_ value: Any) -> Never {
  let data = try! JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
  FileHandle.standardOutput.write(data)
  exit(0)
}

func refuse(_ message: String, _ code: String = "failed") -> Never {
  let data = try! JSONSerialization.data(withJSONObject: ["error": message, "code": code])
  FileHandle.standardOutput.write(data)
  exit(1)
}

func input() -> [String: Any] {
  let data = FileHandle.standardInput.readDataToEndOfFile()
  if data.isEmpty { return [:] }
  guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { refuse("The input is not JSON.") }
  return object
}

// By raw value, which macOS 12 and 13 share with 14's names: 3 was `authorized` before it was `fullAccess`.
func accessName() -> String {
  switch EKEventStore.authorizationStatus(for: .reminder).rawValue {
  case 0: return "notDetermined"
  case 1: return "restricted"
  case 3: return "full"
  case 4: return "writeOnly"
  default: return "denied"
  }
}

func needAccess() {
  if accessName() != "full" { refuse("Dispatch may not see your Reminders. Allow it in System Settings → Privacy & Security → Reminders.", "access") }
}

// --- Dates

let instants: ISO8601DateFormatter = {
  let f = ISO8601DateFormatter()
  f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return f
}()

func instant(_ date: Date?) -> Any { date.map { instants.string(from: $0) } ?? NSNull() }

func date(_ text: Any?) -> Date? {
  guard let text = text as? String else { return nil }
  if let at = instants.date(from: text) { return at }
  return ISO8601DateFormatter().date(from: text)
}

/// A reminder's due day, or the instant it is due at where it has a time.
func dueOf(_ components: DateComponents?) -> Any {
  guard let c = components, let year = c.year, let month = c.month, let day = c.day else { return NSNull() }
  if c.hour != nil {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = c.timeZone ?? .current
    return instant(calendar.date(from: c))
  }
  return String(format: "%04d-%02d-%02d", year, month, day)
}

/// A due day or instant as Reminders keeps it: a day alone, or a day with a time in this Mac's zone.
func componentsOf(_ due: String) -> DateComponents? {
  let parts = due.split(separator: "-").compactMap { Int($0) }
  if due.count == 10, parts.count == 3 { return DateComponents(year: parts[0], month: parts[1], day: parts[2]) }
  guard let at = date(due) else { return nil }
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = .current
  var c = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: at)
  c.timeZone = .current
  return c
}

// --- Repeats

let frequencies: [EKRecurrenceFrequency: String] = [.daily: "DAILY", .weekly: "WEEKLY", .monthly: "MONTHLY", .yearly: "YEARLY"]
// iCalendar's weekdays in EKWeekday's order, Sunday its 1.
let weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]

/// An UNTIL as iCalendar writes one, in UTC.
func untilOf(_ date: Date) -> String {
  let format = DateFormatter()
  format.locale = Locale(identifier: "en_US_POSIX")
  format.timeZone = TimeZone(identifier: "UTC")
  format.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
  return format.string(from: date)
}

/// The end an UNTIL gives: a day alone ends at its last second here, a time as it says.
func untilDate(_ text: String) -> Date? {
  let format = DateFormatter()
  format.locale = Locale(identifier: "en_US_POSIX")
  if text.count == 8 {
    format.timeZone = .current
    format.dateFormat = "yyyyMMdd"
    // The day's last second by the clock, not 86 399 s on, which is an hour out on the days the clocks change.
    return format.date(from: text).flatMap { Calendar.current.date(byAdding: .day, value: 1, to: $0) }.map { $0.addingTimeInterval(-1) }
  }
  format.timeZone = text.hasSuffix("Z") ? TimeZone(identifier: "UTC") : .current
  format.dateFormat = text.hasSuffix("Z") ? "yyyyMMdd'T'HHmmss'Z'" : "yyyyMMdd'T'HHmmss"
  return format.date(from: text)
}

/// A reminder's rule as an RRULE: how often, the days it picks, and when it ends, as server/calendar/ical.js's repeatOf keeps one.
func ruleOf(_ rules: [EKRecurrenceRule]?) -> Any {
  guard let rule = rules?.first, let freq = frequencies[rule.frequency] else { return NSNull() }
  var parts = ["FREQ=\(freq)"]
  if rule.interval > 1 { parts.append("INTERVAL=\(rule.interval)") }
  let numbers = { (list: [NSNumber]?) in (list ?? []).map { $0.stringValue }.joined(separator: ",") }
  if !numbers(rule.monthsOfTheYear).isEmpty { parts.append("BYMONTH=\(numbers(rule.monthsOfTheYear))") }
  if !numbers(rule.daysOfTheMonth).isEmpty { parts.append("BYMONTHDAY=\(numbers(rule.daysOfTheMonth))") }
  let days = (rule.daysOfTheWeek ?? []).map { "\($0.weekNumber == 0 ? "" : String($0.weekNumber))\(weekdays[$0.dayOfTheWeek.rawValue - 1])" }
  if !days.isEmpty { parts.append("BYDAY=\(days.joined(separator: ","))") }
  if !numbers(rule.setPositions).isEmpty { parts.append("BYSETPOS=\(numbers(rule.setPositions))") }
  if (1...7).contains(rule.firstDayOfTheWeek) { parts.append("WKST=\(weekdays[rule.firstDayOfTheWeek - 1])") }
  if let end = rule.recurrenceEnd {
    if end.occurrenceCount > 0 {
      parts.append("COUNT=\(end.occurrenceCount)")
    } else if let date = end.endDate {
      parts.append("UNTIL=\(untilOf(date))")
    }
  }
  return parts.joined(separator: ";")
}

/// An RRULE as Reminders' rule: FREQ and INTERVAL, BYDAY, BYMONTHDAY, BYMONTH and BYSETPOS, and an UNTIL or COUNT.
func recurrenceOf(_ text: String) -> EKRecurrenceRule? {
  var freq: EKRecurrenceFrequency?
  var interval = 1
  var days: [EKRecurrenceDayOfWeek]?
  var monthDays: [NSNumber]?
  var months: [NSNumber]?
  var positions: [NSNumber]?
  var end: EKRecurrenceEnd?
  let numbers = { (value: String) in value.split(separator: ",").compactMap { Int($0) }.map { NSNumber(value: $0) } }
  for part in text.uppercased().split(separator: ";") {
    let pair = part.split(separator: "=", maxSplits: 1).map(String.init)
    guard pair.count == 2 else { continue }
    switch pair[0] {
    case "FREQ": freq = frequencies.first { $0.value == pair[1] }?.key
    case "INTERVAL": interval = Int(pair[1]) ?? 1
    case "BYMONTH": months = numbers(pair[1])
    case "BYMONTHDAY": monthDays = numbers(pair[1])
    case "BYSETPOS": positions = numbers(pair[1])
    case "BYDAY":
      days = pair[1].split(separator: ",").compactMap { token -> EKRecurrenceDayOfWeek? in
        guard let index = weekdays.firstIndex(of: String(token.suffix(2))), let weekday = EKWeekday(rawValue: index + 1) else { return nil }
        let week = Int(token.dropLast(2)) ?? 0
        return week == 0 ? EKRecurrenceDayOfWeek(weekday) : EKRecurrenceDayOfWeek(weekday, weekNumber: week)
      }
    case "COUNT": end = Int(pair[1]).map { EKRecurrenceEnd(occurrenceCount: $0) }
    case "UNTIL": end = untilDate(pair[1]).map { EKRecurrenceEnd(end: $0) }
    default: break
    }
  }
  guard let freq else { return nil }
  return EKRecurrenceRule(
    recurrenceWith: freq, interval: max(1, interval), daysOfTheWeek: days, daysOfTheMonth: monthDays, monthsOfTheYear: months,
    weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: positions, end: end)
}

// --- Lists and reminders

func hex(_ color: CGColor?) -> Any {
  guard let color, let space = CGColorSpace(name: CGColorSpace.sRGB),
        let rgb = color.converted(to: space, intent: .defaultIntent, options: nil)?.components, rgb.count >= 3 else { return NSNull() }
  return String(format: "#%02x%02x%02x", Int(rgb[0] * 255), Int(rgb[1] * 255), Int(rgb[2] * 255))
}

func calendar(_ id: Any?) -> EKCalendar {
  guard let id = id as? String, let found = store.calendar(withIdentifier: id), found.allowedEntityTypes.contains(.reminder) else {
    refuse("That list is no longer in Reminders.", "missing")
  }
  return found
}

func reminder(_ id: Any?) -> EKReminder {
  guard let id = id as? String, let found = store.calendarItem(withIdentifier: id) as? EKReminder else {
    refuse("That reminder is no longer in Reminders.", "missing")
  }
  return found
}

func fetch(_ predicate: NSPredicate) -> [EKReminder] {
  let done = DispatchSemaphore(value: 0)
  var found: [EKReminder] = []
  store.fetchReminders(matching: predicate) { reminders in
    found = reminders ?? []
    done.signal()
  }
  done.wait()
  return found
}

func shape(_ r: EKReminder) -> [String: Any] {
  [
    "remote": r.calendarItemIdentifier,
    "title": r.title ?? "",
    "notes": r.notes ?? "",
    "due": dueOf(r.dueDateComponents),
    // Reminders' high priority is 1, as iCalendar's; 1 to 4 are high.
    "important": (1...4).contains(r.priority),
    "done": r.isCompleted ? instant(r.completionDate ?? Date()) : NSNull(),
    "created": instant(r.creationDate),
    "remind": instant(r.alarms?.compactMap(\.absoluteDate).min()),
    "repeat": ruleOf(r.recurrenceRules),
    "url": r.url?.absoluteString ?? NSNull(),
  ]
}

/// Takes the fields given into a reminder; those not given stay as they are.
func apply(_ fields: [String: Any], to r: EKReminder) {
  if let title = fields["title"] as? String { r.title = title }
  if let notes = fields["notes"] as? String { r.notes = notes.isEmpty ? nil : notes }
  if fields.keys.contains("due") { r.dueDateComponents = (fields["due"] as? String).flatMap(componentsOf) }
  if let important = fields["important"] as? Bool { r.priority = important ? 1 : 0 }
  if fields.keys.contains("remind") {
    r.alarms?.filter { $0.absoluteDate != nil }.forEach { r.removeAlarm($0) }
    if let at = date(fields["remind"]) { r.addAlarm(EKAlarm(absoluteDate: at)) }
  }
  if fields.keys.contains("repeat") {
    r.recurrenceRules?.forEach { r.removeRecurrenceRule($0) }
    if let text = fields["repeat"] as? String, let rule = recurrenceOf(text) {
      // Reminders repeats only from a day; without one, from today.
      if r.dueDateComponents == nil { r.dueDateComponents = Calendar.current.dateComponents([.year, .month, .day], from: Date()) }
      r.addRecurrenceRule(rule)
    }
  }
  if fields.keys.contains("url") { r.url = (fields["url"] as? String).flatMap(URL.init(string:)) }
  if let done = fields["done"] as? Bool { r.isCompleted = done }
}

func save(_ r: EKReminder) {
  do { try store.save(r, commit: true) } catch { refuse(error.localizedDescription) }
}

let command = CommandLine.arguments.dropFirst().first ?? ""
switch command {
case "status":
  answer(["access": accessName()])

case "access":
  if EKEventStore.authorizationStatus(for: .reminder) == .notDetermined {
    let asked = DispatchSemaphore(value: 0)
    if #available(macOS 14, *) {
      store.requestFullAccessToReminders { _, _ in asked.signal() }
    } else {
      store.requestAccess(to: .reminder) { _, _ in asked.signal() }
    }
    asked.wait()
  }
  answer(["access": accessName()])

case "lists":
  needAccess()
  answer(store.calendars(for: .reminder).map {
    ["remote": $0.calendarIdentifier, "name": $0.title, "color": hex($0.cgColor), "writable": $0.allowsContentModifications] as [String: Any]
  })

case "reminders":
  needAccess()
  let given = input()
  let list = [calendar(given["list"])]
  let open = fetch(store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: list))
  let done = fetch(store.predicateForCompletedReminders(withCompletionDateStarting: date(given["since"]), ending: nil, calendars: list))
  answer((open + done).map(shape))

case "create":
  needAccess()
  let given = input()
  let r = EKReminder(eventStore: store)
  r.calendar = calendar(given["list"])
  apply(given["fields"] as? [String: Any] ?? [:], to: r)
  save(r)
  answer(["remote": r.calendarItemIdentifier])

case "update":
  needAccess()
  let given = input()
  let r = reminder(given["remote"])
  apply(given["patch"] as? [String: Any] ?? [:], to: r)
  save(r)
  answer([:] as [String: Any])

case "remove":
  needAccess()
  let given = input()
  guard let id = given["remote"] as? String, let r = store.calendarItem(withIdentifier: id) as? EKReminder else { answer([:] as [String: Any]) }
  do { try store.remove(r, commit: true) } catch { refuse(error.localizedDescription) }
  answer([:] as [String: Any])

case "watch":
  needAccess()
  NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in
    print("changed")
    fflush(stdout)
  }
  // Dispatch closing stdin, or quitting, ends the watch.
  Thread.detachNewThread {
    _ = FileHandle.standardInput.readDataToEndOfFile()
    exit(0)
  }
  RunLoop.main.run()

default:
  refuse("Say status, access, lists, reminders, create, update, remove or watch.")
}
