// How the Shortcuts actions reach Dispatch. What opens something goes as a dispatch: link, as Shortcuts' Open URLs
// would send it, and Dispatch opens it in its window. What reads, the unread count and messages found, asks Dispatch's
// local server, with the key it gives the actions alone: Dispatch writes its address and that key to shortcuts.json in
// its data folder while it runs (main.ts), and the server answers that key only under /api/shortcuts/, which reads and
// sends nothing (server/system/shortcuts.ts). Where Dispatch isn't running, it is opened behind the app in front, and asked once
// it has written the file again.

import AppKit
import Foundation

enum Dispatch {
  struct Failure: Error, CustomLocalizedStringResourceConvertible {
    let localizedStringResource: LocalizedStringResource
  }

  /// Opens a dispatch: link, such as `compose` with its fields; fields without a value are left out.
  static func open(_ what: String, _ fields: [String: String?] = [:]) async throws {
    var link = URLComponents()
    link.scheme = "dispatch"
    link.host = what
    let items = fields.compactMap { key, value in value.flatMap { $0.isEmpty ? nil : URLQueryItem(name: key, value: $0) } }
    link.queryItems = items.isEmpty ? nil : items.sorted { $0.name < $1.name }
    try await open(link.url!)
  }

  static func open(_ link: URL) async throws {
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = true
    do {
      try await NSWorkspace.shared.open([link], withApplicationAt: app, configuration: configuration)
    } catch {
      throw Failure(localizedStringResource: "Dispatch could not be opened.")
    }
  }

  /// What the server answers to GET /api/shortcuts/`path`, decoded.
  static func ask<T: Decodable>(_ path: String, _ query: [String: String?] = [:]) async throws -> T {
    if let connection = connection(), let answer: T = try await ask(connection, path, query) { return answer }
    let connection = try await opened()
    guard let answer: T = try await ask(connection, path, query) else { throw notRunning }
    return answer
  }

  private struct Connection: Decodable {
    let url: URL
    let key: String
    let written: Date?
  }

  private static let notRunning = Failure(localizedStringResource: "Dispatch did not answer. Open it, and try again.")

  /// The answer, or nil where nothing listens at the address, as when Dispatch quit without removing the file.
  private static func ask<T: Decodable>(_ connection: Connection, _ path: String, _ query: [String: String?]) async throws -> T? {
    var components = URLComponents(url: connection.url.appendingPathComponent("api/shortcuts/\(path)"), resolvingAgainstBaseURL: false)!
    let items = query.compactMap { key, value in value.map { URLQueryItem(name: key, value: $0) } }
    components.queryItems = items.isEmpty ? nil : items
    var request = URLRequest(url: components.url!, timeoutInterval: 30)
    request.setValue(connection.key, forHTTPHeaderField: "x-dispatch-shortcuts")
    let data: Data, response: URLResponse
    do {
      (data, response) = try await URLSession.shared.data(for: request)
    } catch {
      return nil
    }
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    // A key from a Dispatch that has since quit, and another that runs on the same port.
    if status == 401 { return nil }
    guard status == 200 else {
      let message = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
      throw Failure(localizedStringResource: "\(message ?? "Dispatch could not answer.")")
    }
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .custom { decoder in
      let text = try decoder.singleValueContainer().decode(String.self)
      let format = ISO8601DateFormatter()
      format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
      if let date = format.date(from: text) { return date }
      format.formatOptions = [.withInternetDateTime]
      if let date = format.date(from: text) { return date }
      throw DecodingError.dataCorruptedError(in: try decoder.singleValueContainer(), debugDescription: "Not a date: \(text)")
    }
    return try decoder.decode(T.self, from: data)
  }

  /// Opens Dispatch behind the app in front, and waits for it to say where it listens, for at most 20 seconds. Outside
  /// Dispatch.app, as the demos run this (scripts/demo/shortcut.swift), nothing is opened.
  private static func opened() async throws -> Connection {
    guard Bundle.main.bundleURL.pathExtension == "appex" else { throw notRunning }
    let before = connection()?.written
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = false
    _ = try? await NSWorkspace.shared.openApplication(at: app, configuration: configuration)
    for _ in 0..<80 {
      try await Task.sleep(nanoseconds: 250_000_000)
      if let connection = connection(), connection.written != before { return connection }
    }
    throw notRunning
  }

  private static func connection() -> Connection? {
    guard let data = FileManager.default.contents(atPath: file) else { return nil }
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .millisecondsSince1970
    return try? decoder.decode(Connection.self, from: data)
  }

  /// shortcuts.json, where Info.plist's DispatchConnection says, from the home folder: the sandbox lets the actions read
  /// that file alone (Actions.entitlements). HOME is the sandbox's own container, so the home folder is the user's record's.
  private static var file: String {
    let relative = Bundle.main.object(forInfoDictionaryKey: "DispatchConnection") as? String ?? "Library/Application Support/Dispatch/shortcuts.json"
    if relative.hasPrefix("/") { return relative }
    let home = getpwuid(getuid()).flatMap { String(validatingUTF8: $0.pointee.pw_dir) } ?? NSHomeDirectory()
    return (home as NSString).appendingPathComponent(relative)
  }

  /// Dispatch.app, which holds these actions in Contents/Extensions.
  private static var app: URL {
    Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  }
}
