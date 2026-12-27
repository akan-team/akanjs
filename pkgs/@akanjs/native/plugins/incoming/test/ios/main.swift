// The Swift of the incoming plugin and of the share extension without a phone (scripts/native-vectors.ts swift):
// main <vectors/shared-text.json> <the activation rule for everything> <… for links> <… for images>, then a Mac's three
import Foundation

var passed = 0
var failed = 0
@MainActor func check<T: Equatable>(_ what: String, _ got: T, _ expected: T) {
    if got == expected { passed += 1 } else { failed += 1; print("FAIL \(what): \(got), not \(expected)") }
}

let arguments = CommandLine.arguments
let vectors = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: arguments[1]))) as! [String: Any]
let cases = { (name: String) in vectors[name] as! [[String: Any]] }
for c in cases("texts") {
    let parts = SharedText.split(c["in"] as! String)
    check("words of \(c["in"]!)", parts.text, c["text"] as? String)
    check("link of \(c["in"]!)", parts.url, c["url"] as? String)
}
for c in cases("types") { check("type \(c)", SharedText.takesType(c["accepts"] as! [String], c["mime"] as! String), c["taken"] as! Bool) }

let kinds = [(mime: "application/vnd.example.board", extensions: ["board"]), (mime: "image/*", extensions: ["png", "jpg"])]
for c in cases("opened") {
    let type = SharedText.openedType(kinds, name: c["name"] as! String, reported: c["reported"] as! String)
    check("opened \(c["name"]!) as \(c["reported"]!)", type, c["type"] as? String)
}

let all = AkanShareRules(["text": true, "links": true, "files": ["image/*"], "maxFiles": 3])
let links = AkanShareRules(["links": true])
let words = AkanShareRules(["text": true])
func compose(_ rules: AkanShareRules, title: String? = nil, content: String? = nil, texts: [String] = [], links: [String] = [], files: Bool = false) -> [String?] {
    let out = AkanShareWords.compose(title: title, content: content, texts: texts, links: links, withFiles: files, rules: rules)
    return [out.title, out.text, out.url, out.refused ? "refused" : nil]
}
check("a page from Safari", compose(all, content: "Example Domain", links: ["https://example.com/"]), ["Example Domain", nil, "https://example.com/", nil])
check("a text with its link beside it", compose(all, texts: ["Look https://example.com/a"], links: ["https://example.com/a"]), [nil, "Look", "https://example.com/a", nil])
check("a link inside a text", compose(all, texts: ["Look https://example.com/a"]), [nil, "Look", "https://example.com/a", nil])
check("two links", compose(all, links: ["https://a.example", "https://b.example"]), [nil, "https://b.example", "https://a.example", nil])
check("a link for an app of texts", compose(words, texts: ["Look"], links: ["https://example.com/a"]), [nil, "Look\nhttps://example.com/a", nil, nil])
check("a text for an app of links", compose(links, texts: ["Buy milk"]), [nil, nil, nil, "refused"])
check("a caption of a file", compose(links, content: "At the beach", files: true), [nil, "At the beach", nil, nil])
check("nothing", compose(all, content: " \n"), [nil, nil, nil, nil])

func part(_ types: [String], file: Bool = false, text: Bool = false, _ accepts: [String]) -> AkanSharePart { .of(types: types, isFile: file, hasText: text, accepts: accepts) }
check("a photo in the format the app takes", part(["public.heic", "public.jpeg"], ["image/jpeg"]), .file(type: "public.jpeg", mime: "image/jpeg"))
check("a photo in its own format", part(["public.heic", "public.jpeg"], ["image/*"]), .file(type: "public.heic", mime: "image/heic"))
check("an image without a format", part(["public.image"], ["image/*"]), .file(type: "public.image", mime: nil))
check("an image with its address", part(["public.png", "public.url"], ["image/*"]), .file(type: "public.png", mime: "image/png"))
check("the same for an app of links", part(["public.png", "public.url"], []), .link)
check("words", part(["public.utf8-plain-text"], text: true, ["*/*"]), .text)
check("a text file", part(["public.plain-text"], file: true, text: true, ["text/*"]), .file(type: "public.plain-text", mime: "text/plain"))
check("a text file nobody takes", part(["public.plain-text"], file: true, text: true, ["image/*"]), .notTaken)
check("an address", part(["public.url"], ["*/*"]), .link)
check("a document nobody takes", part(["com.adobe.pdf", "public.file-url"], file: true, ["image/*"]), .notTaken)
check("a table", part(["public.comma-separated-values-text"], file: true, ["text/csv"]), .file(type: "public.comma-separated-values-text", mime: "text/csv"))

final class Part: NSObject {
    @objc let registeredTypeIdentifiers: [String]
    init(_ types: [String]) { registeredTypeIdentifiers = types }
}
final class Item: NSObject {
    @objc let attachments: [Part]
    init(_ parts: [[String]]) { attachments = parts.map(Part.init) }
}
final class Shared: NSObject {
    @objc let extensionItems: [Item]
    init(_ parts: [[String]]) { extensionItems = [Item(parts)] }
}
let rules = arguments[2...4].map { NSPredicate(format: $0) }
let macRules = arguments[5...7].map { NSPredicate(format: $0) }
for (what, parts, offered) in [
    ("words", [["public.utf8-plain-text"]], [true, true, false]),
    ("an address", [["public.url"]], [true, true, false]),
    ("a photo", [["public.heic", "public.jpeg"]], [true, false, true]),
    ("a document", [["com.adobe.pdf", "public.file-url"]], [true, false, false]),
    ("an archive", [["public.zip-archive", "public.file-url"]], [false, false, false]),
    ("a photo and a film", [["public.png"], ["com.apple.quicktime-movie"]], [true, false, true]),
    ("nothing", [], [false, false, false]),
] as [(String, [[String]], [Bool])] {
    check("\(what) is offered", rules.map { $0.evaluate(with: Shared(parts)) }, offered)
}
for (what, parts, offered) in [
    ("words", [["public.plain-text"]], [true, true, false]),
    ("a selection", [["public.rtf"]], [true, true, false]),
    ("an address", [["public.url"]], [true, true, false]),
    ("a photo", [["public.image", "public.file-url", "public.png"]], [true, false, true]),
    ("a text file", [["public.file-url", "public.plain-text"]], [false, false, false]),
    ("a folder", [["public.file-url", "public.folder"]], [false, false, false]),
] as [(String, [[String]], [Bool])] {
    check("\(what) is offered on a Mac", macRules.map { $0.evaluate(with: Shared(parts)) }, offered)
}

let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
let inbox = IncomingInbox(root: home)
@MainActor func put(_ id: String, at: Date = Date()) throws {
    let folder = home.appendingPathComponent(IncomingInbox.tmp + id)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try Data("x".utf8).write(to: folder.appendingPathComponent("0.txt"))
    try inbox.add(folder, id: id, item: ["v": 1, "kind": "share", "at": at.timeIntervalSince1970 * 1000, "text": id, "files": [["file": "0.txt", "name": "a/b.txt", "mime": "text/plain"]], "skipped": [["name": "c", "reason": "count"]]], for: nil)
}
let ids = { inbox.list().map(\.id) }
try put("one")
check("an item", [inbox.list()[0].text, inbox.list()[0].files[0].name, inbox.list()[0].skipped[0].reason], ["one", "a/b.txt", "count"])
check("its file", try String(contentsOf: inbox.list()[0].files[0].file, encoding: .utf8), "x")
check("arrives", [inbox.takeArrived(), inbox.takeArrived()], [1, 0])
check("the next to sign in gets it", try inbox.setAccount("ann"), true)
check("and its page opens again", [inbox.takeArrived(), inbox.takeArrived()], [1, 0])
check("the same account changes nothing", try inbox.setAccount("ann"), false)
check("another account", try inbox.setAccount("bob"), true)
check("sees none of it", ids(), [])
try put("two")
check("but its own", ids(), ["two"])
check("a sign-out", try inbox.setAccount(nil), true)
check("hides both", ids(), [])
_ = try inbox.setAccount("ann")
check("until the first is back", ids(), ["one"])
inbox.done("../\(home.lastPathComponent)/one")
inbox.done("one")
check("done", ids(), [])
try put("old", at: Date(timeIntervalSinceNow: -8 * 24 * 60 * 60))
try put("new")
try FileManager.default.createDirectory(at: home.appendingPathComponent("tmp-half"), withIntermediateDirectories: true)
inbox.clean()
check("an old item goes, a copy at work stays", [ids().joined(), "\(FileManager.default.fileExists(atPath: home.appendingPathComponent("tmp-half").path))"], ["new", "true"])
inbox.clean(now: Date(timeIntervalSinceNow: 2 * 60 * 60))
check("a leftover goes", FileManager.default.fileExists(atPath: home.appendingPathComponent("tmp-half").path), false)

for id in ids() { inbox.done(id) }
_ = inbox.takeArrived()
let desk = home.appendingPathComponent("desk")
try FileManager.default.createDirectory(at: desk, withIntermediateDirectories: true)
@MainActor func file(_ name: String, _ content: String) throws -> NSItemProvider {
    let url = desk.appendingPathComponent(name)
    try Data(content.utf8).write(to: url)
    let provider = NSItemProvider(contentsOf: url)!
    provider.suggestedName = name
    return provider
}
@MainActor func share(_ parts: [NSItemProvider], content: String? = nil, _ rules: AkanShareRules = all, byAddress: Bool = false) async throws -> [String] {
    let item = NSExtensionItem()
    item.attachments = parts
    item.attributedContentText = content.map(NSAttributedString.init(string:))
    guard case let .saved(left) = try await AkanShareIntake(inbox: inbox, rules: rules, byAddress: byAddress).save([item]) else { return ["nothing"] }
    return left
}
@MainActor func newest() throws -> [String] {
    let item = inbox.list().last!
    defer { inbox.done(item.id) }
    let files = try item.files.map { "\($0.name) \($0.mime) \($0.file.lastPathComponent) \(try String(contentsOf: $0.file, encoding: .utf8))" }
    return [item.title ?? "-", item.text ?? "-", item.url ?? "-"] + files + item.skipped.map { "\($0.name): \($0.reason)" }
}
check("a page is saved", try await share([NSItemProvider(object: NSURL(string: "https://example.com/a")!)], content: "Example"), [])
check("with its title and link", try newest(), ["Example", "-", "https://example.com/a"])
check("words are saved", try await share([NSItemProvider(object: "Look https://example.com/b" as NSString)]), [])
check("their link apart", try newest(), ["-", "Look", "https://example.com/b"])
let several = [try file("a.png", "A"), try file("b.heic", "B"), try file("notes.pdf", "C"), try file("c.png", "D"), try file("d.png", "E")]
check("three of five files are saved", try await share(several, content: "At the beach").count, 2)
check("each whole, the rest named", try newest(), ["-", "At the beach", "-", "a.png image/png 0.png A", "b.heic image/heic 1.heic B", "c.png image/png 2.png D", "notes.pdf: type", "d.png: count"])
let unnamed = NSItemProvider()
unnamed.registerFileRepresentation(forTypeIdentifier: "public.image", visibility: .all) { done in
    done(desk.appendingPathComponent("a.png"), false, nil)
    return nil
}
check("an image without a format is known by its file", try await share([unnamed]), [])
check("as the file is", try newest().last, "a.png image/png 0.png A")
let broken = NSItemProvider()
broken.registerFileRepresentation(forTypeIdentifier: "public.png", visibility: .all) { done in
    done(nil, false, CocoaError(.fileReadNoSuchFile))
    return nil
}
check("a file that is not handed over leaves nothing", try await share([broken]), ["nothing"])
check("a document for an app of images leaves nothing", try await share([try file("e.pdf", "F")]), ["nothing"])

/// A file as the Finder shares it: its address, and its content under a name the system makes up.
@MainActor func lying(_ name: String, _ type: String, _ content: String) throws -> NSItemProvider {
    let url = desk.appendingPathComponent(name)
    try Data(content.utf8).write(to: url)
    let provider = NSItemProvider(object: url as NSURL)
    provider.registerDataRepresentation(forTypeIdentifier: type, visibility: .all) { done in
        done(Data("copy".utf8), nil)
        return nil
    }
    return provider
}
let photo = try lying("벽지 1.png", "public.png", "W")
check("a Mac's file is saved", try await share([photo], byAddress: true), [])
check("from where it lies, with its name", try newest().last, "벽지 1.png image/png 0.png W")
check("the person's stays", FileManager.default.fileExists(atPath: desk.appendingPathComponent("벽지 1.png").path), true)
check("one the app takes none of has its name", try await share([photo, try lying("plan.pdf", "com.adobe.pdf", "P")], byAddress: true), ["plan.pdf"])
_ = try newest()
let gone = try lying("gone.png", "public.png", "G")
try FileManager.default.removeItem(at: desk.appendingPathComponent("gone.png"))
check("one that cannot be read there is saved from its content", try await share([gone], byAddress: true), [])
check("as the system names it", try newest().last?.hasSuffix(" image/png 0.png copy"), true)
let rich = NSItemProvider()
rich.registerDataRepresentation(forTypeIdentifier: "public.rtf", visibility: .all) { done in
    done(Data(#"{\rtf1\ansi Look {\b here}: https://example.com/c}"#.utf8), nil)
    return nil
}
check("a selection is saved", try await share([rich], byAddress: true), [])
check("as its words", try newest(), ["-", "Look here:", "https://example.com/c"])

let slow = NSItemProvider()
slow.registerFileRepresentation(forTypeIdentifier: "public.png", visibility: .all) { done in
    let work = Progress(totalUnitCount: 1)
    work.cancellationHandler = { done(nil, false, CocoaError(.userCancelled)) }
    return work
}
let item = NSExtensionItem()
item.attachments = [slow]
let intake = AkanShareIntake(inbox: inbox, rules: all)
let copying = Task { try await intake.save([item]) }
while try FileManager.default.contentsOfDirectory(atPath: home.path).allSatisfy({ !$0.hasPrefix(IncomingInbox.tmp) }) { await Task.yield() }
intake.cancel()
check("a closed sheet", { if case .failure(is CancellationError) = $0 { true } else { false } }(await copying.result), true)
check("leaves nothing", [ids().joined(), "\(try FileManager.default.contentsOfDirectory(atPath: home.path).filter { $0.hasPrefix(IncomingInbox.tmp) }.count)"], ["", "0"])
let linking = NSItemProvider()
linking.registerDataRepresentation(forTypeIdentifier: "public.url", visibility: .all) { done in
    let work = Progress(totalUnitCount: 1)
    work.cancellationHandler = { done(nil, CocoaError(.userCancelled)) }
    return work
}
item.attachments = [linking]
item.attributedContentText = NSAttributedString(string: "Example")
let second = AkanShareIntake(inbox: inbox, rules: all)
let reading = Task { try await second.save([item]) }
while try FileManager.default.contentsOfDirectory(atPath: home.path).allSatisfy({ !$0.hasPrefix(IncomingInbox.tmp) }) { await Task.yield() }
second.cancel()
check("nor does one closed while its link is read", { if case .failure(is CancellationError) = $0 { true } else { false } }(await reading.result), true)
check("which had a title already", ids(), [])

let board = desk.appendingPathComponent("Plan.board")
try Data("plan".utf8).write(to: board)
try inbox.open(board, as: "application/vnd.example.board", for: nil)
check("an opened file is an item of its own kind", inbox.list().map(\.kind), ["open"])
check("copied, with its name", try newest(), ["-", "-", "-", "Plan.board application/vnd.example.board 0.board plan"])
check("the sender's stays", FileManager.default.fileExists(atPath: board.path), true)
try inbox.open(desk.appendingPathComponent("gone.board"), as: "application/vnd.example.board", for: nil)
check("one that cannot be read is named", try newest(), ["-", "-", "-", "gone.board: unreadable"])
try inbox.open(board, as: nil, for: nil)
check("and one the app takes none of", try newest(), ["-", "-", "-", "Plan.board: type"])

let large = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: large, withIntermediateDirectories: true)
@MainActor func holes(_ name: String, megabytes: UInt64) throws -> URL {
    let url = large.appendingPathComponent(name)
    try Data().write(to: url)
    let handle = try FileHandle(forWritingTo: url)
    try handle.truncate(atOffset: megabytes << 20)
    try handle.close()
    return url
}
let film = try holes("Film.board", megabytes: 501)
try inbox.open(film, as: "application/vnd.example.board", for: nil)
check("one larger than the inbox is refused for its size", try newest(), ["-", "-", "-", "Film.board: size"])
check("and leaves room for a share", try await share([try file("a.png", "A")]), [])
_ = try newest()
try inbox.open(try holes("Half.board", megabytes: 499), as: "application/vnd.example.board", for: nil)
let half = inbox.list().last!
check("a share counts what was opened", try await share([NSItemProvider(contentsOf: try holes("b.png", megabytes: 2))!]), ["nothing"])
try inbox.open(try holes("c.board", megabytes: 2), as: "application/vnd.example.board", for: nil)
check("as an opened file does", try newest(), ["-", "-", "-", "c.board: size"])
inbox.done(half.id)

_ = try inbox.setAccount("dee")
try inbox.open(board, as: "application/vnd.example.board", for: "cy")
check("a file that took long is not for who signed in meanwhile", ids(), [])
var finish: (() -> Void)?
let late = NSItemProvider()
late.registerFileRepresentation(forTypeIdentifier: "public.png", visibility: .all) { done in
    DispatchQueue.main.async { finish = { done(desk.appendingPathComponent("a.png"), false, nil) } }
    return nil
}
let sharing = Task { try await share([late]) }
while finish == nil { await Task.yield() }
_ = try inbox.setAccount("cy")
check("but for who opened it", inbox.list().map(\.kind), ["open"])
finish?()
_ = try await sharing.value
check("nor is a share", inbox.list().map(\.kind), ["open"])
_ = try inbox.setAccount("dee")
check("it is for who shared it", inbox.list().map(\.kind), ["share"])

try FileManager.default.removeItem(at: large)
try FileManager.default.removeItem(at: home)

print("swift incoming: \(passed)/\(passed + failed)")
exit(failed == 0 ? 0 : 1)
