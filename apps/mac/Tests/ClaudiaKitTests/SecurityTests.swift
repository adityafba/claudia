import Testing
import Foundation
@testable import ClaudiaKit

struct SecurityTests {
    @Test func testTokenIsPrivateRandomAndAtomicallyReplacesSymlink() throws {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: home) }
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        let victim = home.appendingPathComponent("untouched")
        try "asli".write(to: victim, atomically: true, encoding: .utf8)
        let file = home.appendingPathComponent(".local-session")
        try FileManager.default.createSymbolicLink(at: file, withDestinationURL: victim)
        let first = try LocalSessionToken.write(home: home)
        #expect(first.count == 64)
        #expect(first.allSatisfy { "0123456789abcdef".contains($0) })
        #expect(try String(contentsOf: victim) == "asli")
        #expect(try String(contentsOf: file) == first)
        let attributes = try FileManager.default.attributesOfItem(atPath: file.path)
        #expect((attributes[.posixPermissions] as? NSNumber)?.intValue == 0o600)
        #expect(try LocalSessionToken.write(home: home) != first)
        #expect(!(try FileManager.default.contentsOfDirectory(atPath: home.path).contains { $0.hasSuffix(".tmp") }))
    }

    @Test func testOnlyExactLoopbackOriginCanNavigate() {
        #expect(WebPolicy.isLocal(URL(string: "http://127.0.0.1:3737/mesin/setup")!, port: 3737))
        for value in ["http://localhost:3737/", "http://127.0.0.1:3738/", "https://127.0.0.1:3737/",
                      "http://127.0.0.1.evil.test:3737/", "file:///tmp/x", "http://user@127.0.0.1:3737/"] {
            #expect(!WebPolicy.isLocal(URL(string: value)!, port: 3737))
        }
        #expect(!(WebPolicy.mayOpenExternally(URL(string: "javascript:alert(1)")!)))
    }

    @Test func testBridgeRejectsUnexpectedCommandsAndUnboundedInput() {
        #expect(WebPolicy.notification(["type": "notify", "title": "Halo", "body": "Pesan"]) != nil)
        for message: [String: Any] in [
            ["type": "login", "title": "Halo", "body": "Pesan"],
            ["type": "notify", "title": 7, "body": "Pesan"],
            ["type": "notify", "title": " ", "body": "Pesan"],
            ["type": "notify", "title": "Halo", "body": String(repeating: "x", count: 2001)],
            ["type": "notify", "title": "Halo", "body": "Pesan", "command": "open"],
        ] { #expect(WebPolicy.notification(message) == nil) }
    }
}
