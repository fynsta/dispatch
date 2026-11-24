// dispatch-speech: Apple's speech recognition for Dispatch's dictation, on the Mac (server/voice/voice.js runs it).
//
//   dispatch-speech status --locales en-US,de-DE   whether it may be used, and each language's model
//   dispatch-speech authorize                      asks macOS once whether Dispatch may recognise speech, which
//                                                  SFSpeechRecognizer needs and SpeechAnalyzer doesn't
//   dispatch-speech install --locale de-DE         downloads a language's model: { progress } lines, then { done }
//   dispatch-speech listen --locale de-DE [--words "Anna, Jonas"]
//                                                  hears 16 kHz mono 16-bit PCM on stdin until it ends, and says what
//                                                  it hears: { volatile } as it hears it, { final } once it is sure
//
// Every line on stdout is JSON; a failure is { error, code }. From macOS 26 it uses SpeechAnalyzer and SpeechTranscriber,
// before it SFSpeechRecognizer on this Mac alone (requiresOnDeviceRecognition): audio never leaves it either way. It never
// opens the microphone; Dispatch's page does, and its audio comes here. Built by scripts/build-helpers.sh.

import AVFoundation
import Foundation
import Speech

func say(_ line: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: line), let text = String(data: data, encoding: .utf8) else { return }
  FileHandle.standardOutput.write((text + "\n").data(using: .utf8)!)
}

func fail(_ message: String, _ code: String) -> Never {
  say(["error": message, "code": code])
  exit(0)
}

func option(_ name: String) -> String? {
  let args = CommandLine.arguments
  guard let at = args.firstIndex(of: name), at + 1 < args.count else { return nil }
  return args[at + 1]
}

func authorization() -> String {
  switch SFSpeechRecognizer.authorizationStatus() {
  case .authorized: return "authorized"
  case .denied: return "denied"
  case .restricted: return "restricted"
  default: return "notDetermined"
  }
}

/// The audio the page sends: 16 kHz, mono, 16-bit.
let pcmFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!

/// Reads stdin a tenth of a second at a time, handing each piece to `onAudio` as a buffer, and calls `onEnd` when it ends.
func readInput(onAudio: @escaping (AVAudioPCMBuffer) -> Void, onEnd: @escaping () -> Void) {
  Thread.detachNewThread {
    let input = FileHandle.standardInput
    var carry = Data()
    while true {
      let data = input.readData(ofLength: 3200)
      if data.isEmpty { break }
      carry.append(data)
      let usable = carry.count - carry.count % 2
      if usable == 0 { continue }
      let frames = AVAudioFrameCount(usable / 2)
      guard let buffer = AVAudioPCMBuffer(pcmFormat: pcmFormat, frameCapacity: frames) else { continue }
      buffer.frameLength = frames
      _ = carry.withUnsafeBytes { raw in
        memcpy(buffer.int16ChannelData![0], raw.baseAddress!, usable)
      }
      carry.removeFirst(usable)
      onAudio(buffer)
    }
    onEnd()
  }
}

/// Converts the page's audio to the format the recogniser wants.
final class Converter {
  let converter: AVAudioConverter
  let format: AVAudioFormat
  init?(to format: AVAudioFormat) {
    guard let converter = AVAudioConverter(from: pcmFormat, to: format) else { return nil }
    self.converter = converter
    self.format = format
  }
  func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    if format == pcmFormat { return buffer }
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / pcmFormat.sampleRate) + 16
    guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
    var given = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if given {
        status.pointee = .noDataNow
        return nil
      }
      given = true
      status.pointee = .haveData
      return buffer
    }
    return error == nil ? out : nil
  }
}

let command = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ""
let locale = Locale(identifier: option("--locale") ?? "en-US")
let words = (option("--words") ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }

@available(macOS 26, *)
func transcriberFor(_ locale: Locale) async -> SpeechTranscriber? {
  guard let supported = await SpeechTranscriber.supportedLocale(equivalentTo: locale) else { return nil }
  return SpeechTranscriber(locale: supported, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
}

func status() async {
  let asked = (option("--locales") ?? "en-US").split(separator: ",").map { Locale(identifier: String($0)) }
  var locales: [String: String] = [:]
  if #available(macOS 26, *) {
    for l in asked {
      guard let transcriber = await transcriberFor(l) else {
        locales[l.identifier] = "unsupported"
        continue
      }
      switch await AssetInventory.status(forModules: [transcriber]) {
      case .installed: locales[l.identifier] = "installed"
      case .downloading: locales[l.identifier] = "downloading"
      case .supported: locales[l.identifier] = "downloadable"
      default: locales[l.identifier] = "unsupported"
      }
    }
    say(["authorized": authorization(), "engine": "analyzer", "locales": locales])
  } else {
    for l in asked {
      let recognizer = SFSpeechRecognizer(locale: l)
      locales[l.identifier] = recognizer == nil ? "unsupported" : recognizer!.supportsOnDeviceRecognition ? "installed" : "settings"
    }
    say(["authorized": authorization(), "engine": "recognizer", "locales": locales])
  }
}

func authorize() async {
  let _: Void = await withCheckedContinuation { done in
    SFSpeechRecognizer.requestAuthorization { _ in done.resume() }
  }
  say(["authorized": authorization()])
}

func install() async {
  guard #available(macOS 26, *) else { fail("Download it in System Settings → Keyboard → Dictation.", "settings") }
  guard let transcriber = await transcriberFor(locale) else { fail("macOS can’t recognise that language.", "unsupported") }
  do {
    guard let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) else {
      say(["done": true])
      return
    }
    let watch = Task {
      while !Task.isCancelled {
        say(["progress": request.progress.fractionCompleted])
        try? await Task.sleep(nanoseconds: 250_000_000)
      }
    }
    try await request.downloadAndInstall()
    watch.cancel()
    say(["progress": 1.0])
    say(["done": true])
  } catch {
    fail("The language couldn’t be downloaded: \(error.localizedDescription)", "download")
  }
}

@available(macOS 26, *)
func listenWithAnalyzer() async {
  guard let transcriber = await transcriberFor(locale) else { fail("macOS can’t recognise that language.", "unsupported") }
  if await AssetInventory.status(forModules: [transcriber]) != .installed { fail("The language’s model isn’t on this Mac yet.", "download") }
  let analyzer = SpeechAnalyzer(modules: [transcriber])
  guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]), let converter = Converter(to: format) else {
    fail("Speech recognition can’t take this audio.", "format")
  }
  if !words.isEmpty {
    let context = AnalysisContext()
    context.contextualStrings[.general] = words
    try? await analyzer.setContext(context)
  }
  let (inputs, builder) = AsyncStream<AnalyzerInput>.makeStream()
  let results = Task {
    do {
      for try await result in transcriber.results {
        let text = String(result.text.characters)
        say(result.isFinal ? ["final": text] : ["volatile": text])
      }
    } catch {
      say(["error": "Speech recognition stopped: \(error.localizedDescription)", "code": "recognition"])
    }
  }
  do {
    try await analyzer.prepareToAnalyze(in: format)
    try await analyzer.start(inputSequence: inputs)
  } catch {
    fail("Speech recognition couldn’t start: \(error.localizedDescription)", "start")
  }
  let ended: Void = await withCheckedContinuation { done in
    readInput(onAudio: { buffer in
      if let converted = converter.convert(buffer) { builder.yield(AnalyzerInput(buffer: converted)) }
    }, onEnd: { done.resume() })
  }
  _ = ended
  builder.finish()
  try? await analyzer.finalizeAndFinishThroughEndOfInput()
  _ = await results.result
}

/// Before macOS 26: SFSpeechRecognizer, on this Mac alone. A task ends at each pause it hears as the end of what was said;
/// the next one starts with the audio that follows.
func listenWithRecognizer() async {
  guard let recognizer = SFSpeechRecognizer(locale: locale) else { fail("macOS can’t recognise that language.", "unsupported") }
  guard recognizer.supportsOnDeviceRecognition else { fail("Download the language in System Settings → Keyboard → Dictation.", "settings") }
  let lock = NSLock()
  var request: SFSpeechAudioBufferRecognitionRequest?
  var tasks: [SFSpeechRecognitionTask] = []
  var finished = 0

  func begin() -> SFSpeechAudioBufferRecognitionRequest {
    let next = SFSpeechAudioBufferRecognitionRequest()
    next.requiresOnDeviceRecognition = true
    next.shouldReportPartialResults = true
    next.contextualStrings = words
    if #available(macOS 13, *) { next.addsPunctuation = true }
    let task = recognizer.recognitionTask(with: next) { result, error in
      if let result {
        let text = result.bestTranscription.formattedString
        say(result.isFinal ? ["final": text] : ["volatile": text])
        if result.isFinal {
          lock.lock()
          finished += 1
          if request === next { request = nil }
          lock.unlock()
        }
      } else if error != nil {
        lock.lock()
        finished += 1
        if request === next { request = nil }
        lock.unlock()
      }
    }
    tasks.append(task)
    return next
  }

  let _: Void = await withCheckedContinuation { done in
    readInput(onAudio: { buffer in
      lock.lock()
      let current = request ?? begin()
      request = current
      lock.unlock()
      current.append(buffer)
    }, onEnd: {
      lock.lock()
      request?.endAudio()
      lock.unlock()
      done.resume()
    })
  }
  func allFinished() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return finished >= tasks.count
  }
  // What was said last is finished, or given up on after ten seconds.
  for _ in 0..<100 {
    if allFinished() { break }
    try? await Task.sleep(nanoseconds: 100_000_000)
  }
}

func listen() async {
  if #available(macOS 26, *) {
    await listenWithAnalyzer()
  } else {
    let status = authorization()
    if status == "denied" || status == "restricted" { fail("Dispatch may not recognise speech.", status) }
    await listenWithRecognizer()
  }
}

switch command {
case "status": await status()
case "authorize": await authorize()
case "install": await install()
case "listen": await listen()
default: fail("Say status, authorize, install or listen.", "usage")
}
exit(0)
