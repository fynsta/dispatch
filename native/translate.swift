// Apple's translation on this Mac, through the Translation framework (see server/translation/apple.ts, which runs this),
// for Settings → General → Translate with. It needs macOS 26, which lets an app translate without a window of Apple's;
// before that, it says so. A language has to be downloaded before it can be translated, which `prepare` asks for.
// One command a run, its input as JSON on stdin and its answer as JSON on stdout; a refusal is { "error", "code" } and
// exit status 1.
//
//   languages                   → [tag]: the languages it can translate between
//   translate { text, from, to } → { text }: `from` may be left out, to be told from the text; paragraphs are kept.
//                                  Refuses with "missing" when a language isn't downloaded, "unsupported" when it can't translate it.
//   prepare { from, to, frame }  → { installed }: shows Apple's prompt to download what translating `from` into `to`
//                                  needs, over `frame`, and answers once it is downloaded; "cancelled" when it isn't wanted.

import AppKit
import Foundation
import NaturalLanguage
import SwiftUI
import Translation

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

@available(macOS 26, *)
func languages() async -> [String] {
  Array(Set(await LanguageAvailability().supportedLanguages.map { $0.minimalIdentifier })).sorted()
}

/// A paragraph's lines joined with <br>, unless it says <br> itself.
func joined(_ paragraph: String) -> String {
  paragraph.contains("<br>") ? paragraph : paragraph.replacingOccurrences(of: "\n", with: "<br>")
}

/// The translation of a paragraph joined with <br>, back in lines.
func split(_ translation: String, like paragraph: String) -> String {
  paragraph.contains("<br>") ? translation : translation.replacingOccurrences(of: #"\s*<br\s*/?>\s*"#, with: "\n", options: .regularExpression)
}

@available(macOS 26, *)
func translate(_ text: String, from: String?, to: String) async -> String {
  let target = Locale.Language(identifier: to)
  guard let source = from.map({ Locale.Language(identifier: $0) }) ?? NLLanguageRecognizer.dominantLanguage(for: text).map({ Locale.Language(identifier: $0.rawValue) }) else {
    refuse("Its language can’t be told.", "unsupported")
  }
  switch await LanguageAvailability().status(from: source, to: target) {
  case .unsupported: refuse("This Mac can’t translate it.", "unsupported")
  case .supported: refuse("The language isn’t downloaded.", "missing")
  default: break
  }
  // Paragraphs go one a request, so the translation keeps them apart; blank ones stay as they are. Apple's translation
  // takes each line of a paragraph alone, which loses what it means (a name signing off is translated as a word) and
  // gives back a blank line for each break; joined with <br>, which it keeps, a paragraph is read whole and keeps its lines.
  let paragraphs = text.components(separatedBy: "\n\n")
  let requests = paragraphs.enumerated().compactMap { index, paragraph in
    paragraph.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : TranslationSession.Request(sourceText: joined(paragraph), clientIdentifier: String(index))
  }
  do {
    let session = TranslationSession(installedSource: source, target: target)
    var translated = paragraphs
    for response in try await session.translations(from: requests) {
      if let index = response.clientIdentifier.flatMap(Int.init) { translated[index] = split(response.targetText, like: paragraphs[index]) }
    }
    return translated.joined(separator: "\n\n")
  } catch {
    refuse(error.localizedDescription)
  }
}

/// Asks for what translating `source` into `target` needs, with Apple's prompt, and waits until it is downloaded.
@available(macOS 26, *)
struct Prepare: View {
  let source: Locale.Language
  let target: Locale.Language

  var body: some View {
    Color.clear.translationTask(TranslationSession.Configuration(source: source, target: target)) { session in
      do {
        try await session.prepareTranslation()
      } catch {
        refuse("The download was cancelled.", "cancelled")
      }
      // The prompt answers once the user agrees; the download goes on after it.
      let availability = LanguageAvailability()
      for _ in 0..<600 where await availability.status(from: source, to: target) != .installed {
        try? await Task.sleep(for: .seconds(1))
      }
      if await availability.status(from: source, to: target) == .installed { answer(["installed": true]) }
      refuse("The language didn’t finish downloading.", "missing")
    }
  }
}

/// Shows Apple's prompt over `frame` (Dispatch's window, from the top left of the main display), from a window that can't be
/// seen, so the prompt looks like Dispatch's own. Never returns.
@available(macOS 26, *)
func prepare(from: String, to: String, frame: [String: Double]?) -> Never {
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  let screen = NSScreen.screens.first?.frame ?? .zero
  let size = NSSize(width: frame?["width"] ?? 640, height: frame?["height"] ?? 480)
  let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
  if let frame { window.setFrameOrigin(NSPoint(x: frame["x"] ?? 0, y: screen.height - (frame["y"] ?? 0) - size.height)) } else { window.center() }
  window.isOpaque = false
  window.backgroundColor = .clear
  window.hasShadow = false
  window.level = .floating
  window.contentView = NSHostingView(rootView: Prepare(source: Locale.Language(identifier: from), target: Locale.Language(identifier: to)))
  window.makeKeyAndOrderFront(nil)
  app.activate()
  app.run()
  exit(0)
}

@main struct Translate {
  // Not async: `prepare` runs the app's event loop on the main thread, which an async main would keep busy.
  static func main() {
    guard #available(macOS 26, *) else { refuse("Translating on this Mac needs macOS 26.", "unsupported") }
    let command = CommandLine.arguments.dropFirst().first ?? ""
    switch command {
    case "languages":
      Task { answer(await languages()) }
    case "translate":
      let given = input()
      guard let text = given["text"] as? String, let to = given["to"] as? String else { refuse("Give the text and the language to translate into.") }
      Task { answer(["text": await translate(text, from: given["from"] as? String, to: to)]) }
    case "prepare":
      let given = input()
      guard let from = given["from"] as? String, let to = given["to"] as? String else { refuse("Give the languages to download.") }
      prepare(from: from, to: to, frame: given["frame"] as? [String: Double])
    default:
      refuse("Unknown command: \(command)")
    }
    dispatchMain()
  }
}
