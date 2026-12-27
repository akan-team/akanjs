// The Swift of the documents plugin without a phone (scripts/native-vectors.ts swift).
import Foundation

var passed = 0
var failed = 0
@MainActor func check<T: Equatable>(_ what: String, _ got: T, _ expected: T) {
    if got == expected { passed += 1 } else { failed += 1; print("FAIL \(what): \(got), not \(expected)") }
}

let files = FileManager.default
let home = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
let desk = home.appendingPathComponent("desk")
let copies = home.appendingPathComponent("copies")
for folder in [desk, copies] { try files.createDirectory(at: folder, withIntermediateDirectories: true) }

@MainActor func started() -> KeptDocuments { KeptDocuments(folder: home.appendingPathComponent("app")) { "text/\($0.pathExtension)" } }
@MainActor func put(_ name: String, _ text: String) throws -> URL {
    let url = desk.appendingPathComponent(name)
    try Data(text.utf8).write(to: url)
    return url
}
@MainActor func copy() -> URL { copies.appendingPathComponent(UUID().uuidString) }
func text(_ url: URL) -> String? { try? String(contentsOf: url, encoding: .utf8) }
@MainActor func kept(_ url: URL, by documents: KeptDocuments, for account: String? = nil) throws -> AkanNativeKeptFile? {
    let read = copy()
    try files.copyItem(at: url, to: read)
    return documents.keep(url, copy: read, for: account)
}
@MainActor func saved(_ file: AkanNativeKeptFile, _ text: String, over version: String?, by documents: KeptDocuments) -> Result<AkanNativeKeptFile, NoDocument> {
    guard let kept = documents.find(file.id) else { return .failure(.gone) }
    do { return .success(try documents.save(kept, Data(text.utf8), over: version)) } catch { return .failure(.of(error)) }
}
func why<T>(_ result: Result<T, NoDocument>) -> NoDocument? { if case .failure(let problem) = result { problem } else { nil } }
@MainActor func read(_ id: String, by documents: KeptDocuments) -> String? {
    let target = copy()
    guard let kept = documents.find(id) else { return "unknown" }
    do { _ = try documents.open(kept, into: target) } catch { return NoDocument.of(error).rawValue }
    return text(target)
}

var documents = started()
let plan = try put("Plan.board", "the old plan")
try files.setAttributes([.posixPermissions: 0o640], ofItemAtPath: plan.path)
let first = try kept(plan, by: documents)!
check("a kept file", [first.name, "\(first.writable)", "\(first.lasting)"], ["Plan.board", "true", "true"])

let second = try saved(first, "the new plan", over: first.version, by: documents).get()
check("a save", text(plan), "the new plan")
check("gives the version the next one needs", why(saved(second, "a third plan", over: second.version, by: documents)), nil)
check("leaves nothing beside it", try files.contentsOfDirectory(atPath: desk.path), ["Plan.board"])
check("and its rights", try files.attributesOfItem(atPath: plan.path)[.posixPermissions] as? Int, 0o640)

try Data("their plan".utf8).write(to: plan)
check("another app's change is seen", why(saved(first, "mine", over: second.version, by: documents)), .changed)
check("and stays", text(plan), "their plan")
check("until the person says so", why(saved(first, "mine", over: nil, by: documents)), nil)
check("then it is over", text(plan), "mine")

try files.setAttributes([.posixPermissions: 0o440], ofItemAtPath: plan.path)
check("a file for reading", documents.recent().map(\.writable), [false])
check("is not written", why(saved(first, "no", over: nil, by: documents)), .refused)
try files.setAttributes([.posixPermissions: 0o640], ofItemAtPath: plan.path)
try files.setAttributes([.posixPermissions: 0o555], ofItemAtPath: desk.path)
check("one that cannot be replaced", why(saved(first, "no", over: nil, by: documents)), .refused)
check("stays whole", text(plan), "mine")
try files.setAttributes([.posixPermissions: 0o755], ofItemAtPath: desk.path)

documents = started()
check("a restart", documents.recent().map(\.id), [first.id])
check("finds the file", read(first.id, by: documents), "mine")
let moved = desk.appendingPathComponent("Plan B.board")
try files.moveItem(at: plan, to: moved)
check("also under another name", documents.recent().map(\.name), ["Plan B.board"])
check("and saves it there", why(saved(first, "plan b", over: nil, by: documents)), nil)
check("in its place", [text(moved), text(plan)], ["plan b", nil])

let trash = desk.appendingPathComponent(".Trash")
try files.createDirectory(at: trash, withIntermediateDirectories: true)
try files.moveItem(at: moved, to: trash.appendingPathComponent("Plan B.board"))
check("a deleted one", documents.recent().count, 0)
check("is gone", [read(first.id, by: documents), why(saved(first, "x", over: nil, by: documents))?.rawValue], ["gone", "gone"])
check("one nobody kept", read("../documents", by: documents), "unknown")

let one = try put("One.board", "1")
let two = try put("Two.board", "2")
let ofNobody = try kept(one, by: documents)!
_ = try kept(two, by: documents)!
check("the last one first", documents.recent().map(\.name), ["Two.board", "One.board"])
check("the same file again is the same document", try kept(one, by: documents)?.id, ofNobody.id)
check("in front", documents.recent().map(\.name), ["One.board", "Two.board"])
documents.setAccount("ann")
check("who signs in next gets them", documents.recent().count, 2)
check("not one opened for somebody else", try kept(one, by: documents, for: "bob") == nil, true)
documents.setAccount(nil)
check("an ended session shows none", [documents.recent().count, documents.find(ofNobody.id) == nil ? 0 : 1], [0, 0])
documents = started()
documents.setAccount("bob")
check("nobody else sees them", documents.recent().count, 0)
documents.setAccount("ann")
check("she does again", documents.recent().count, 2)
documents.forget()
documents.setAccount(nil)
documents = started()
documents.setAccount("ann")
check("a sign-out forgets them", documents.recent().count, 0)

for number in 0..<101 { _ = try kept(try put("\(number).board", "\(number)"), by: documents) }
check("a hundred are kept", documents.recent().count, 100)
check("and the oldest goes", documents.recent().last?.name, "1.board")

try files.removeItem(at: home)
print("swift documents: \(passed)/\(passed + failed)")
exit(failed == 0 ? 0 : 1)
