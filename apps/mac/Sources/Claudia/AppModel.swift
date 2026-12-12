import AppKit
import SwiftUI
import ClaudiaKit

@MainActor
final class AppModel: ObservableObject {
    @Published var connected = false
    @Published var paused = false
    @Published var pending: [PendingApproval] = []
    @Published var activeIDs: Set<Int> = []
    @Published var errorMessage: String?
    @Published var changingAutomation = false
    @Published var changingServices = false
    @Published var checkingUpdate = false
    @Published var updateAvailable = false
    @Published var updateStatus: String?
    @Published var serviceStatus = "Layanan aplikasi belum diaktifkan."
    private var streamTask: Task<Void, Never>?
    private var mainWindow: MainWindow?
    private var setupWindow: SetupAssistant?

    var status: String {
        connected ? "\(activeIDs.count) misi berjalan · \(pending.count) menunggu keputusanmu" : "Daemon tidak berjalan"
    }

    func start() {
        guard streamTask == nil else { return }
        Notifications.shared.model = self
        Notifications.shared.configure()
        serviceStatus = BackgroundServices.status
        streamTask = Task { await listen() }
        if !UserDefaults.standard.bool(forKey: "setupAssistantShown") {
            UserDefaults.standard.set(true, forKey: "setupAssistantShown")
            openSetup()
        }
    }

    func refresh() async throws {
        let galaxy: Galaxy = try await DaemonClient.get("api/galaxy")
        activeIDs = Set(galaxy.activeRuns.map(\.id))
        pending = galaxy.pendingApprovals.sorted { $0.id < $1.id }
        paused = galaxy.paused != nil
        connected = true
        if let info: UpdateCheckPayload = try? await DaemonClient.get("api/update"), info.available {
            let summary = UpdateSummary.format(info)
            updateAvailable = summary.available
            updateStatus = summary.statusLine
        }
    }

    private func listen() async {
        var backoff: UInt64 = 1
        while !Task.isCancelled {
            let configuration = URLSessionConfiguration.ephemeral
            configuration.timeoutIntervalForRequest = 60
            configuration.timeoutIntervalForResource = 86_400
            let session = URLSession(configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
            var lastHeartbeat = Date()
            var watchdog: Task<Void, Never>?
            do {
                var request = try DaemonClient.request("api/events")
                request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                request.timeoutInterval = 60
                let (bytes, response) = try await session.bytes(for: request)
                guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                      http.mimeType == "text/event-stream" else { throw ClientError.unavailable }
                watchdog = Task {
                    while !Task.isCancelled {
                        try? await Task.sleep(for: .seconds(5))
                        if Date().timeIntervalSince(lastHeartbeat) >= 45 {
                            connected = false
                            session.invalidateAndCancel()
                            return
                        }
                    }
                }
                // Subscribe first so events during the snapshot are buffered by URLSession.
                try await refresh()
                var parser = SSEParser()
                for try await line in bytes.lines {
                    try Task.checkCancellation()
                    guard let event = parser.consume(line) else { continue }
                    if event.name == "heartbeat" { lastHeartbeat = Date(); backoff = 1 }
                    await receive(event)
                }
            } catch {
                // Do not print requests, configuration or server errors: they can contain secrets.
                connected = false
            }
            watchdog?.cancel()
            session.invalidateAndCancel()
            connected = false
            guard !Task.isCancelled else { return }
            try? await Task.sleep(for: .seconds(backoff))
            backoff = min(backoff * 2, 30)
        }
    }

    private func receive(_ event: SSEEvent) async {
        guard let bytes = event.data.data(using: .utf8),
              let data = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any] else { return }
        let id = data["id"] as? Int
        switch event.name {
        case "run.started": if let id { activeIDs.insert(id) }
        case "run.finished":
            if let id {
                activeIDs.remove(id)
                if data["status"] as? String == "succeeded" {
                    await Notifications.shared.missionFinished(id: id, persona: data["personaId"] as? String ?? "Claudia")
                }
            }
        case "approval.created":
            if let approval = try? JSONDecoder().decode(PendingApproval.self, from: bytes),
               !pending.contains(where: { $0.id == approval.id }) {
                pending.append(approval)
                await Notifications.shared.approval(approval)
            }
        case "approval.decided":
            if let id { pending.removeAll { $0.id == id }; Notifications.shared.removeApproval(id) }
        case "worker.paused": paused = true
        case "worker.resumed": paused = false
        default: break
        }
    }

    func toggleAutomation() {
        guard !changingAutomation else { return }
        changingAutomation = true
        Task {
            defer { changingAutomation = false }
            do {
                try await DaemonClient.post(paused ? "api/worker/resume" : "api/worker/pause",
                                            body: ["reason": "Dijeda dari aplikasi Mac"])
                try await refresh()
                errorMessage = nil
            } catch { errorMessage = "Otomasi belum berubah. Periksa sambungan dan coba lagi." }
        }
    }

    func checkForUpdates() {
        guard !checkingUpdate else { return }
        checkingUpdate = true
        updateStatus = "Memeriksa pembaruan…"
        Task {
            defer { checkingUpdate = false }
            do {
                let payload: UpdateCheckPayload = try await DaemonClient.post("api/update/check", timeout: 65)
                let summary = UpdateSummary.format(payload)
                updateAvailable = summary.available
                updateStatus = summary.statusLine
                await Notifications.shared.updateResult(
                    title: summary.notificationTitle,
                    body: summary.notificationBody,
                    openSettings: summary.available
                )
            } catch {
                updateStatus = "Pemeriksaan pembaruan gagal. Periksa sambungan daemon."
            }
        }
    }

    func openMain(_ path: String = "/") {
        if mainWindow == nil { mainWindow = MainWindow() }
        mainWindow?.open(path: path)
    }

    func openPrerequisites() {
        setupWindow = SetupAssistant(model: self, initialStep: 4)
        setupWindow?.present()
    }

    func openSetup() {
        if setupWindow == nil { setupWindow = SetupAssistant(model: self) }
        setupWindow?.present()
    }

    func finishSetup(openPersona: Bool) {
        UserDefaults.standard.set(true, forKey: "setupAssistantCompleted")
        setupWindow?.close()
        if openPersona { openMain("/persona-baru") }
    }

    func registerServices() {
        guard !changingServices else { return }
        changingServices = true
        Task {
            defer { changingServices = false; serviceStatus = BackgroundServices.status }
            do { try await BackgroundServices.register(); errorMessage = nil }
            catch { errorMessage = (error as? LocalizedError)?.errorDescription ?? "Layanan belum berhasil diaktifkan." }
        }
    }

    func unregisterServices() {
        Task {
            do { try await BackgroundServices.unregister(); serviceStatus = BackgroundServices.status }
            catch { errorMessage = "Layanan belum berhasil dinonaktifkan. Periksa Item Masuk di Pengaturan Sistem." }
        }
    }
}
