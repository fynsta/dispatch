import AppKit
import Foundation
import NaturalLanguage
import SwiftUI
import Translation

@available(macOS 26, *)
func languages() async -> [String] {
  Array(Set(await LanguageAvailability().supportedLanguages.map { $0.minimalIdentifier })).sorted()
}

// Apple's translation takes each line alone and gives back a blank line for each break; joined with <br>, a text is read whole.
func withBreaksMarked(_ paragraph: String) -> String {
  paragraph.contains("<br>") ? paragraph : paragraph.replacingOccurrences(of: "\n", with: "<br>")
}

func withLinesBack(_ translation: String, like paragraph: String) -> String {
  paragraph.contains("<br>") ? translation : translation.replacingOccurrences(of: #"\s*<br\s*/?>\s*"#, with: "\n", options: .regularExpression)
}

func isBlank(_ text: String) -> Bool {
  text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
}

func sayPiece(_ index: Int, _ text: String) {
  say(["index": index, "text": text])
}

@available(macOS 26, *)
func languageOf(_ texts: [String], given: String?) -> Locale.Language {
  guard let tag = given ?? NLLanguageRecognizer.dominantLanguage(for: texts.joined(separator: "\n\n"))?.rawValue else {
    refuse("Its language can’t be told.", "unsupported")
  }
  return Locale.Language(identifier: tag)
}

@available(macOS 26, *)
func refuseUnlessInstalled(from source: Locale.Language, to target: Locale.Language) async {
  switch await LanguageAvailability().status(from: source, to: target) {
  case .unsupported: refuse("This Mac can’t translate it.", "unsupported")
  case .supported: refuse("The language isn’t downloaded.", "missing")
  default: break
  }
}

@available(macOS 26, *)
func translate(_ texts: [String], from: String?, to: String) async -> Never {
  let source = languageOf(texts, given: from)
  let target = Locale.Language(identifier: to)
  await refuseUnlessInstalled(from: source, to: target)
  for (index, text) in texts.enumerated() where isBlank(text) { sayPiece(index, text) }
  let requests = texts.enumerated().filter { !isBlank($0.element) }.map { TranslationSession.Request(sourceText: withBreaksMarked($0.element), clientIdentifier: String($0.offset)) }
  // The batch's answers stop coming once nothing holds its session.
  let session = TranslationSession(installedSource: source, target: target)
  do {
    for try await response in session.translate(batch: requests) {
      if let index = response.clientIdentifier.flatMap(Int.init) { sayPiece(index, withLinesBack(response.targetText, like: texts[index])) }
    }
    exit(0)
  } catch {
    refuse(error.localizedDescription)
  }
}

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
      guard let texts = given["texts"] as? [String], let to = given["to"] as? String else { refuse("Give the texts and the language to translate into.") }
      Task { await translate(texts, from: given["from"] as? String, to: to) }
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
