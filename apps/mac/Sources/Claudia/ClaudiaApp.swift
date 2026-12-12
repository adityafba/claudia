import SwiftUI

@main
struct ClaudiaApp: App {
    @StateObject private var model = AppModel()
    @AppStorage("notifyMissionFinished") private var notifyMissionFinished = false

    var body: some Scene {
        MenuBarExtra {
            Text(model.status)
            if let error = model.errorMessage { Text(error) }
            Divider()
            Button("Keputusan menunggu (\(model.pending.count))") {
                if let approval = model.pending.first { model.openMain("/keputusan/\(approval.id)") }
            }.disabled(model.pending.isEmpty)
            Button("Buka Claudia") { model.openMain() }.keyboardShortcut("o")
            Button(model.paused ? "Lanjutkan otomasi" : "Jeda otomasi") { model.toggleAutomation() }
                .disabled(!model.connected || model.changingAutomation)
            Button("Pemeriksaan sistem") { model.openMain("/mesin/setup") }
            Button("Panduan awal") { model.openSetup() }
            Toggle("Beri tahu saat misi selesai", isOn: $notifyMissionFinished)
            Menu("Layanan latar belakang") {
                Button("Aktifkan layanan aplikasi") { model.registerServices() }.disabled(model.changingServices)
                Button("Nonaktifkan layanan aplikasi") { model.unregisterServices() }
                Button("Buka Item Masuk") { BackgroundServices.openSettings() }
            }
            Button("Tentang Claudia") {
                NSApp.orderFrontStandardAboutPanel(options: [.applicationName: "Claudia",
                    .credits: NSAttributedString(string: "Claudia by a.f.b.a")])
                NSApp.activate(ignoringOtherApps: true)
            }
            Divider()
            Button("Keluar") { NSApplication.shared.terminate(nil) }.keyboardShortcut("q")
        } label: {
            MenuStar(pending: !model.pending.isEmpty)
                .task { model.start() }
        }
    }
}

private struct MenuStar: View {
    let pending: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        Image(systemName: "sparkle")
            .symbolRenderingMode(.palette)
            .foregroundStyle(pending ? Color(red: 0.95, green: 0.71, blue: 0.27) : .primary)
            .symbolEffect(.pulse, options: .repeating, isActive: pending && !reduceMotion)
            .accessibilityLabel(pending ? "Claudia, keputusan menunggu" : "Claudia")
    }
}
