// What Dispatch's Shortcuts actions read, asked as they ask it (native/shortcuts/Dispatch.swift), for demos: record.cjs
// builds this with Dispatch.swift and an Info.plist whose DispatchConnection names the demo backend's shortcuts.json,
// and runs it as `shortcut <path> <query as JSON>`, which prints the answer as JSON. It reads only; opening is the
// dispatch: links' part, which demos show apart.

import Foundation


@main
struct Shortcut {
  static func main() async {
    let arguments = CommandLine.arguments
    let path = arguments.count > 1 ? arguments[1] : "unread"
    let query = (arguments.count > 2 ? try? JSONDecoder().decode([String: String].self, from: Data(arguments[2].utf8)) : nil) ?? [:]
    do {
      let answer: Raw = try await Dispatch.ask(path, query)
      FileHandle.standardOutput.write(answer.data)
    } catch {
      FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: ["error": "\(error)"]))
      exit(1)
    }
  }
}

/// The answer as the server gave it, to print.
struct Raw: Decodable {
  let data: Data
  init(from decoder: Decoder) throws {
    data = try JSONSerialization.data(withJSONObject: try decoder.singleValueContainer().decode(JSONValue.self).object)
  }
}

indirect enum JSONValue: Decodable {
  case string(String), number(Double), bool(Bool), null, array([JSONValue]), object([String: JSONValue])
  init(from decoder: Decoder) throws {
    let value = try decoder.singleValueContainer()
    if value.decodeNil() { self = .null }
    else if let b = try? value.decode(Bool.self) { self = .bool(b) }
    else if let n = try? value.decode(Double.self) { self = .number(n) }
    else if let s = try? value.decode(String.self) { self = .string(s) }
    else if let a = try? value.decode([JSONValue].self) { self = .array(a) }
    else { self = .object(try value.decode([String: JSONValue].self)) }
  }
  var object: Foundation.NSObject {
    switch self {
    case .string(let s): return s as NSString
    case .number(let n): return NSNumber(value: n)
    case .bool(let b): return NSNumber(value: b)
    case .null: return NSNull()
    case .array(let a): return a.map(\.object) as NSArray
    case .object(let o): return o.mapValues(\.object) as NSDictionary
    }
  }
}
