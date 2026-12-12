import AppKit
import ServiceManagement
import ClaudiaKit

enum ServiceError: LocalizedError {
    case missingRuntime, customHome, legacyServices, initialization, registration
    var errorDescription: String? {
        switch self {
        case .missingRuntime: return "Bundle ini belum membawa mesin Claudia. Gunakan bundle dengan runtime atau pemasangan Terminal."
        case .customHome: return "Layanan aplikasi memakai ~/claudia. Folder pengembangan khusus perlu layanan yang dijalankan sendiri."
        case .legacyServices: return "Layanan Terminal masih terpasang. Jalankan claudia service uninstall sebelum memakai layanan aplikasi."
        case .initialization: return "Folder Claudia belum berhasil disiapkan. Periksa pemasangan lalu coba lagi."
        case .registration: return "Layanan belum berhasil didaftarkan. Periksa Pengaturan Sistem → Umum → Item Masuk."
        }
    }
}

@MainActor
enum BackgroundServices {
    static let names = ["dev.claudia.daemon.plist", "dev.claudia.web.plist"]

    static var status: String {
        let statuses = names.map { SMAppService.agent(plistName: $0).status }
        if statuses.allSatisfy({ $0 == .enabled }) { return "Layanan latar belakang aktif." }
        if statuses.contains(.requiresApproval) { return "Izinkan Claudia di Pengaturan Sistem → Umum → Item Masuk." }
        return "Layanan aplikasi belum diaktifkan."
    }

    static func register() async throws {
        guard let resources = Bundle.main.resourceURL,
              FileManager.default.isExecutableFile(atPath: resources.appendingPathComponent("runtime/node").path) else {
            throw ServiceError.missingRuntime
        }
        let defaultHome = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("claudia").standardizedFileURL
        guard AppConfiguration.home == defaultHome else { throw ServiceError.customHome }
        let legacy = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/LaunchAgents")
        guard !names.contains(where: { FileManager.default.fileExists(atPath: legacy.appendingPathComponent($0).path) }) else {
            throw ServiceError.legacyServices
        }
        let node = resources.appendingPathComponent("runtime/node")
        let root = resources.appendingPathComponent("app")
        let initialized = await Task.detached(priority: .userInitiated) {
            let process = Process()
            process.executableURL = node
            process.arguments = [root.appendingPathComponent("apps/cli/dist/main.js").path, "init"]
            var environment = ProcessInfo.processInfo.environment
            environment["CLAUDIA_HOME"] = defaultHome.path
            environment["CLAUDIA_APP_ROOT"] = root.path
            process.environment = environment
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            do { try process.run(); process.waitUntilExit(); return process.terminationStatus == 0 }
            catch { return false }
        }.value
        guard initialized else { throw ServiceError.initialization }
        for name in names {
            let service = SMAppService.agent(plistName: name)
            if service.status == .notRegistered {
                do { try service.register() } catch { throw ServiceError.registration }
            }
        }
    }

    static func unregister() async throws {
        for name in names {
            let service = SMAppService.agent(plistName: name)
            if service.status == .enabled || service.status == .requiresApproval { try await service.unregister() }
        }
    }

    static func openSettings() { SMAppService.openSystemSettingsLoginItems() }
}
