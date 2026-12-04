import Foundation

func say(_ value: Any) {
  let data = try! JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
  FileHandle.standardOutput.write(data + Data("\n".utf8))
}

func answer(_ value: Any) -> Never {
  say(value)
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
