import XCTest
@testable import ClaudiaKit

final class SecurityTests: XCTestCase {
    func testTokenIsPrivateRandomAndAtomicallyReplacesSymlink() throws {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: home) }
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        let victim = home.appendingPathComponent("untouched")
        try "asli".write(to: victim, atomically: true, encoding: .utf8)
        let file = home.appendingPathComponent(".local-session")
        try FileManager.default.createSymbolicLink(at: file, withDestinationURL: victim)
        let first = try LocalSessionToken.write(home: home)
        XCTAssertEqual(first.count, 64)
        XCTAssertTrue(first.allSatisfy { "0123456789abcdef".contains($0) })
        XCTAssertEqual(try String(contentsOf: victim), "asli")
        XCTAssertEqual(try String(contentsOf: file), first)
        let attributes = try FileManager.default.attributesOfItem(atPath: file.path)
        XCTAssertEqual((attributes[.posixPermissions] as? NSNumber)?.intValue, 0o600)
        XCTAssertNotEqual(try LocalSessionToken.write(home: home), first)
        XCTAssertFalse(try FileManager.default.contentsOfDirectory(atPath: home.path).contains { $0.hasSuffix(".tmp") })
    }

    func testOnlyExactLoopbackOriginCanNavigate() {
        XCTAssertTrue(WebPolicy.isLocal(URL(string: "http://127.0.0.1:3737/mesin/setup")!, port: 3737))
        for value in ["http://localhost:3737/", "http://127.0.0.1:3738/", "https://127.0.0.1:3737/",
                      "http://127.0.0.1.evil.test:3737/", "file:///tmp/x", "http://user@127.0.0.1:3737/"] {
            XCTAssertFalse(WebPolicy.isLocal(URL(string: value)!, port: 3737), value)
        }
        XCTAssertFalse(WebPolicy.mayOpenExternally(URL(string: "javascript:alert(1)")!))
    }

    func testBridgeRejectsUnexpectedCommandsAndUnboundedInput() {
        XCTAssertNotNil(WebPolicy.notification(["type": "notify", "title": "Halo", "body": "Pesan"]))
        for message: [String: Any] in [
            ["type": "login", "title": "Halo", "body": "Pesan"],
            ["type": "notify", "title": 7, "body": "Pesan"],
            ["type": "notify", "title": " ", "body": "Pesan"],
            ["type": "notify", "title": "Halo", "body": String(repeating: "x", count: 2001)],
            ["type": "notify", "title": "Halo", "body": "Pesan", "command": "open"],
        ] { XCTAssertNil(WebPolicy.notification(message)) }
    }
}
