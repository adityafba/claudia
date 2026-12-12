import Foundation
import Security
import Darwin

public enum LocalSessionToken {
    /// The temporary file is private from creation, and rename replaces symlinks
    /// rather than following them. Neither the API token nor a session cookie is written here.
    public static func write(home: URL) throws -> String {
        var random = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, random.count, &random) == errSecSuccess else {
            throw SessionError.random
        }
        let token = random.map { String(format: "%02x", $0) }.joined()
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        let temporary = home.appendingPathComponent(".local-session.\(UUID().uuidString).tmp")
        let destination = home.appendingPathComponent(".local-session")
        let descriptor = Darwin.open(temporary.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode_t(0o600))
        guard descriptor >= 0 else { throw SessionError.file }
        defer { Darwin.close(descriptor); try? FileManager.default.removeItem(at: temporary) }
        let data = Data(token.utf8)
        try data.withUnsafeBytes { bytes in
            var offset = 0
            while offset < bytes.count {
                let written = Darwin.write(descriptor, bytes.baseAddress!.advanced(by: offset), bytes.count - offset)
                if written < 0 && errno == EINTR { continue }
                guard written > 0 else { throw SessionError.file }
                offset += written
            }
        }
        guard fsync(descriptor) == 0, Darwin.rename(temporary.path, destination.path) == 0 else { throw SessionError.file }
        return token
    }
}

public enum SessionError: LocalizedError {
    case random, file
    public var errorDescription: String? { "Sesi aplikasi belum dapat dibuat. Periksa akses folder Claudia lalu buka ulang." }
}
