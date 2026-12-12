import Testing
import Foundation
@testable import ClaudiaKit

struct SSEParserTests {
    @Test func testDaemonFrameAndHeartbeat() {
        var parser = SSEParser()
        #expect(parser.consume("event: approval.created") == nil)
        #expect(parser.consume("data: {\"id\":7}") == nil)
        #expect(parser.consume("") == SSEEvent(name: "approval.created", data: "{\"id\":7}", id: nil))
        #expect(parser.consume("event: heartbeat") == nil)
        #expect(parser.consume("data: {\"now\":\"2026\"}") == nil)
        #expect(parser.consume("")?.name == "heartbeat")
    }

    @Test func testCommentsMultilineBOMAndCRLF() {
        var parser = SSEParser()
        for line in ["\u{feff}: connected\r", "id: 12\r", "data: pertama\r", "data:  kedua\r", "unknown: ignored\r"] {
            #expect(parser.consume(line) == nil)
        }
        #expect(parser.consume("\r") == SSEEvent(name: "message", data: "pertama\n kedua", id: "12"))
        #expect(parser.consume("data:") == nil)
        #expect(parser.consume("") == SSEEvent(name: "message", data: "", id: "12"))
    }

    @Test func testEmptyFramesResetNameAndIgnoreInvalidID() {
        var parser = SSEParser()
        for line in ["event: forgotten", "id: good", "id: bad\0id", "", ": keepalive", ""] {
            #expect(parser.consume(line) == nil)
        }
        #expect(parser.consume("data: next") == nil)
        #expect(parser.consume("") == SSEEvent(name: "message", data: "next", id: "good"))
    }

    @Test func testOversizedFrameIsDiscardedAndNextFrameRecovers() {
        var parser = SSEParser()
        #expect(parser.consume("data: " + String(repeating: "x", count: SSEParser.maximumFrameBytes)) == nil)
        #expect(parser.consume("data: tail") == nil)
        #expect(parser.consume("") == nil)
        #expect(parser.consume("data: pulih") == nil)
        #expect(parser.consume("")?.data == "pulih")
    }

    @Test func testFrameNeedsBlankLineAndColonlessDataIsValid() {
        var parser = SSEParser()
        #expect(parser.consume("event: pending") == nil)
        #expect(parser.consume("data") == nil)
        #expect(parser.consume("")?.data == "")
    }
}
