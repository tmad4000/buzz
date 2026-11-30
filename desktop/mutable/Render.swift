import Foundation
import JavaScriptCore

// A fresh context for each render exposes only JavaScript built-ins and the rows.
// The host bounds execution time by terminating this disposable process.
struct Input: Decodable {
    let code: String
    let rows: [[String: String]]
}
do {
    let input = try JSONDecoder().decode(Input.self, from: FileHandle.standardInput.readDataToEndOfFile())
    guard let context = JSContext() else { throw NSError(domain: "JavaScriptCore", code: 1) }
    context.evaluateScript(input.code)
    guard context.exception == nil, let function = context.objectForKeyedSubscript("renderBuzz"),
          let result = function.call(withArguments: [input.rows]), context.exception == nil,
          result.isString, let html = result.toString(), !html.isEmpty, html.utf8.count <= 524288 else {
        throw NSError(domain: "Invalid view", code: 2)
    }
    FileHandle.standardOutput.write(Data(html.utf8))
} catch {
    FileHandle.standardError.write(Data("The view must define renderBuzz(rows) and return HTML.\n".utf8))
    exit(1)
}
