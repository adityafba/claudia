import Foundation

public enum WebPolicy {
    public static func isLocal(_ url: URL, port: Int) -> Bool {
        url.scheme == "http" && url.host == "127.0.0.1" && (url.port ?? 80) == port && url.user == nil && url.password == nil
    }

    public static func mayOpenExternally(_ url: URL) -> Bool {
        ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") && url.user == nil && url.password == nil
    }

    public static func notification(_ message: Any) -> (title: String, body: String)? {
        guard let message = message as? [String: Any], Set(message.keys) == ["type", "title", "body"],
              message["type"] as? String == "notify", let title = message["title"] as? String,
              let body = message["body"] as? String, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              title.utf16.count <= 200, body.utf16.count <= 2000,
              !title.contains("\0"), !body.contains("\0") else { return nil }
        return (title, body)
    }
}
