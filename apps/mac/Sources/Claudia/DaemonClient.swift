import Foundation
import ClaudiaKit

struct PendingApproval: Decodable, Identifiable {
    let id: Int
    let personaId: String
    let action: String
}

struct Galaxy: Decodable {
    struct Run: Decodable { let id: Int }
    let activeRuns: [Run]
    let pendingApprovals: [PendingApproval]
    let paused: String?
}

struct Health: Decodable { let ok: Bool; let paused: Bool }
struct Doctor: Decodable {
    struct Check: Decodable { let id: String; let status: String; let detail: String }
    let checks: [Check]
}

enum ClientError: LocalizedError {
    case unavailable, rejected(Int)
    var errorDescription: String? {
        switch self {
        case .unavailable: return "Daemon tidak berjalan. Periksa kembali penyiapan mesin."
        case .rejected(let status): return "Permintaan belum berhasil (\(status)). Periksa di Claudia lalu coba lagi."
        }
    }
}

/// Never follow a redirect carrying Authorization off the configured loopback endpoint.
final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

struct DaemonClient {
    private static let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)

    static func request(_ path: String, method: String = "GET", body: [String: Any]? = nil, timeout: TimeInterval = 20) throws -> URLRequest {
        let config = try AppConfiguration.load()
        var request = URLRequest(url: config.daemonURL.appendingPathComponent(path))
        request.httpMethod = method
        request.timeoutInterval = timeout
        request.setValue("Bearer \(config.apiToken)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    static func data(_ path: String, method: String = "GET", body: [String: Any]? = nil, timeout: TimeInterval = 20) async throws -> Data {
        let (data, response) = try await session.data(for: request(path, method: method, body: body, timeout: timeout))
        guard let http = response as? HTTPURLResponse else { throw ClientError.unavailable }
        guard (200..<300).contains(http.statusCode) else { throw ClientError.rejected(http.statusCode) }
        return data
    }

    static func get<T: Decodable>(_ path: String) async throws -> T {
        try JSONDecoder().decode(T.self, from: await data(path))
    }

    static func post(_ path: String, body: [String: Any] = [:], timeout: TimeInterval = 20) async throws {
        _ = try await data(path, method: "POST", body: body, timeout: timeout)
    }

    static func post<T: Decodable>(_ path: String, body: [String: Any] = [:], timeout: TimeInterval = 20) async throws -> T {
        try JSONDecoder().decode(T.self, from: await data(path, method: "POST", body: body, timeout: timeout))
    }
}
