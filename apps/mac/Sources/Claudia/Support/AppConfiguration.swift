import Foundation

public struct AppConfiguration: Decodable, Sendable {
    public let apiToken: String
    public let apiPort: Int
    public let webPort: Int

    enum CodingKeys: String, CodingKey { case apiToken, apiPort, webPort }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        apiToken = try values.decode(String.self, forKey: .apiToken)
        apiPort = try values.decodeIfPresent(Int.self, forKey: .apiPort) ?? 3738
        webPort = try values.decodeIfPresent(Int.self, forKey: .webPort) ?? 3737
        guard apiToken.count >= 32, (1...65535).contains(apiPort), (1...65535).contains(webPort) else {
            throw ConfigurationError.invalid
        }
    }

    public static var home: URL {
        let value = ProcessInfo.processInfo.environment["CLAUDIA_HOME"] ?? ""
        if !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return URL(fileURLWithPath: value, isDirectory: true).standardizedFileURL
        }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("claudia", isDirectory: true)
    }

    public static func load(home: URL = Self.home) throws -> Self {
        try JSONDecoder().decode(Self.self, from: Data(contentsOf: home.appendingPathComponent("config.json")))
    }

    public var daemonURL: URL { URL(string: "http://127.0.0.1:\(apiPort)")! }
    public var webURL: URL { URL(string: "http://127.0.0.1:\(webPort)")! }
}

public enum ConfigurationError: LocalizedError {
    case invalid
    public var errorDescription: String? { "Konfigurasi Claudia belum siap. Buka panduan penyiapan." }
}
