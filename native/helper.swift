// What every helper here shares (scripts/build-helpers.sh builds each with it): one command a run, its input as JSON on
// stdin and its answer as JSON on stdout; a refusal is { "error", "code" } and exit status 1.

import Foundation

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
