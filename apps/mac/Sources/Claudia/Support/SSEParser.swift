import Foundation

public struct SSEEvent: Equatable, Sendable {
    public let name: String
    public let data: String
    public let id: String?
}

/// Consumes lines without their CR/LF terminator. A blank line dispatches a frame;
/// an unterminated frame at EOF is deliberately discarded (the SSE protocol).
public struct SSEParser: Sendable {
    private var name = ""
    private var data: [String] = []
    private var lastID: String?
    private var size = 0
    private var overflow = false
    private var firstLine = true
    public static let maximumFrameBytes = 256 * 1024

    public init() {}

    public mutating func consume(_ rawLine: String) -> SSEEvent? {
        var line = rawLine
        if firstLine {
            firstLine = false
            if line.first == "\u{feff}" { line.removeFirst() }
        }
        if line.hasSuffix("\r") { line.removeLast() }
        if line.isEmpty {
            defer { name = ""; data = []; size = 0; overflow = false }
            guard !data.isEmpty, !overflow else { return nil }
            return SSEEvent(name: name.isEmpty ? "message" : name,
                            data: data.joined(separator: "\n"), id: lastID)
        }
        guard !line.hasPrefix(":"), !overflow else { return nil }
        size += line.utf8.count
        if size > Self.maximumFrameBytes {
            overflow = true
            data.removeAll()
            return nil
        }
        let parts = line.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        var value = parts.count == 2 ? String(parts[1]) : ""
        if value.hasPrefix(" ") { value.removeFirst() }
        switch parts[0] {
        case "event": name = value
        case "data": data.append(value)
        case "id" where !value.contains("\0"): lastID = value
        default: break // retry and unknown fields do not affect application data.
        }
        return nil
    }
}
