import XCTest
@testable import ClaudiaKit

final class SSEParserTests: XCTestCase {
    func testDaemonFrameAndHeartbeat() {
        var parser = SSEParser()
        XCTAssertNil(parser.consume("event: approval.created"))
        XCTAssertNil(parser.consume("data: {\"id\":7}"))
        XCTAssertEqual(parser.consume(""), SSEEvent(name: "approval.created", data: "{\"id\":7}", id: nil))
        XCTAssertNil(parser.consume("event: heartbeat"))
        XCTAssertNil(parser.consume("data: {\"now\":\"2026\"}"))
        XCTAssertEqual(parser.consume("")?.name, "heartbeat")
    }

    func testCommentsMultilineBOMAndCRLF() {
        var parser = SSEParser()
        for line in ["\u{feff}: connected\r", "id: 12\r", "data: pertama\r", "data:  kedua\r", "unknown: ignored\r"] {
            XCTAssertNil(parser.consume(line))
        }
        XCTAssertEqual(parser.consume("\r"), SSEEvent(name: "message", data: "pertama\n kedua", id: "12"))
        XCTAssertNil(parser.consume("data:"))
        XCTAssertEqual(parser.consume(""), SSEEvent(name: "message", data: "", id: "12"))
    }

    func testEmptyFramesResetNameAndIgnoreInvalidID() {
        var parser = SSEParser()
        for line in ["event: forgotten", "id: good", "id: bad\0id", "", ": keepalive", ""] {
            XCTAssertNil(parser.consume(line))
        }
        XCTAssertNil(parser.consume("data: next"))
        XCTAssertEqual(parser.consume(""), SSEEvent(name: "message", data: "next", id: "good"))
    }

    func testOversizedFrameIsDiscardedAndNextFrameRecovers() {
        var parser = SSEParser()
        XCTAssertNil(parser.consume("data: " + String(repeating: "x", count: SSEParser.maximumFrameBytes)))
        XCTAssertNil(parser.consume("data: tail"))
        XCTAssertNil(parser.consume(""))
        XCTAssertNil(parser.consume("data: pulih"))
        XCTAssertEqual(parser.consume("")?.data, "pulih")
    }

    func testFrameNeedsBlankLineAndColonlessDataIsValid() {
        var parser = SSEParser()
        XCTAssertNil(parser.consume("event: pending"))
        XCTAssertNil(parser.consume("data"))
        XCTAssertEqual(parser.consume("")?.data, "")
    }
}
