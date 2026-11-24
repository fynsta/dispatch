import AppKit
import Foundation

enum Dispatch {
  struct Failure: Error, CustomLocalizedStringResourceConvertible {
    let localizedStringResource: LocalizedStringResource
  }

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

  // The sandbox lets the actions read that file alone, and HOME is its own container: the home folder is the user's record's.
  private static var file: String {
    let relative = Bundle.main.object(forInfoDictionaryKey: "DispatchConnection") as? String ?? "Library/Application Support/Dispatch/shortcuts.json"
    if relative.hasPrefix("/") { return relative }
    let home = getpwuid(getuid()).flatMap { String(validatingUTF8: $0.pointee.pw_dir) } ?? NSHomeDirectory()
    return (home as NSString).appendingPathComponent(relative)
  }

  private static var app: URL {
    Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  }
}
