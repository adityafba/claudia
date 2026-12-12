import Foundation

public struct Prerequisite: Decodable, Identifiable {
    public let id: String
    public let name: String
    public let purpose: String
    public let required: Bool
    public var ready: Bool
    public let ownerAction: String?
    public let commands: [[String]]
    public var status: String { ready ? "✓ Siap" : ownerAction == nil ? "Belum siap" : "Perlu tindakanmu" }
}

public struct PrerequisiteProgress: Decodable {
    public let id: String
    public let name: String
    public let state: String
    public let detail: String
    public var label: String {
        switch state {
        case "ready": return "✓ Siap"
        case "installing": return "Sedang dipasang…"
        case "action": return "Perlu tindakanmu"
        default: return detail
        }
    }
}
