import Foundation

public struct UpdateRelease: Decodable, Equatable {
    public let version: String
    public let commit: String
    public let ref: String?

    public init(version: String, commit: String, ref: String? = nil) {
        self.version = version
        self.commit = commit
        self.ref = ref
    }
}

public struct UpdateCheckPayload: Decodable {
    public let available: Bool
    public let current: UpdateRelease
    public let latest: UpdateRelease?
    public let notes: [String]?
    public let error: String?

    public init(available: Bool, current: UpdateRelease, latest: UpdateRelease? = nil, notes: [String]? = nil, error: String? = nil) {
        self.available = available
        self.current = current
        self.latest = latest
        self.notes = notes
        self.error = error
    }
}

public struct UpdateSummaryResult: Equatable {
    public let available: Bool
    public let statusLine: String
    public let notificationTitle: String
    public let notificationBody: String
}

public enum UpdateSummary {
    public static func versionLabel(_ release: UpdateRelease) -> String {
        if release.ref == "main" {
            let short = String(release.commit.prefix(7))
            return short.isEmpty ? "main" : "main (\(short))"
        }
        return "v\(release.version)"
    }

    public static func format(_ payload: UpdateCheckPayload) -> UpdateSummaryResult {
        if let err = payload.error?.trimmingCharacters(in: .whitespacesAndNewlines), !err.isEmpty {
            return UpdateSummaryResult(
                available: false,
                statusLine: "Pembaruan: \(err)",
                notificationTitle: "Pemeriksaan pembaruan",
                notificationBody: String(err.prefix(200))
            )
        }
        if payload.available {
            let label = payload.latest.map(versionLabel) ?? "versi baru"
            let count = payload.notes?.count ?? 0
            let body = count > 0
                ? "\(label) — \(count) perubahan. Buka Pengaturan untuk memperbarui."
                : "\(label) siap dipasang. Buka Pengaturan untuk memperbarui."
            return UpdateSummaryResult(
                available: true,
                statusLine: "Pembaruan tersedia: \(label)",
                notificationTitle: "Pembaruan Claudia tersedia",
                notificationBody: body
            )
        }
        let current = "v\(payload.current.version)"
        return UpdateSummaryResult(
            available: false,
            statusLine: "Claudia sudah terbaru (\(current))",
            notificationTitle: "Claudia sudah terbaru",
            notificationBody: "Versi terpasang: \(current)."
        )
    }
}
