import SwiftUI

@main
struct ClaudiaApp: App {
    @StateObject private var model = AppModel()
    @AppStorage("notifyMissionFinished") private var notifyMissionFinished = false

    var body: some Scene {
        MenuBarExtra {
            Text(model.status)
            if let update = model.updateStatus { Text(update) }
            if let error = model.errorMessage { Text(error) }
            Divider()
            Button("Keputusan menunggu (\(model.pending.count))") {
                if let approval = model.pending.first { model.openMain("/keputusan/\(approval.id)") }
            }.disabled(model.pending.isEmpty)
            Button("Buka Claudia") { model.openMain() }.keyboardShortcut("o")
            Button(model.paused ? "Lanjutkan otomasi" : "Jeda otomasi") { model.toggleAutomation() }
                .disabled(!model.connected || model.changingAutomation)
            Button("Periksa perlengkapan") { model.openPrerequisites() }
            Button("Pemeriksaan sistem") { model.openMain("/mesin/setup") }
            Button(model.checkingUpdate ? "Memeriksa pembaruan…" : "Periksa pembaruan") { model.checkForUpdates() }
                .disabled(!model.connected || model.checkingUpdate)
            Button("Perbarui sekarang…") { model.openMain("/pengaturan#pembaruan") }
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
    var body: some View {
        Image(nsImage: pending ? ClaudiaMenuBarIcon.pendingGold : ClaudiaMenuBarIcon.template)
            .renderingMode(pending ? .original : .template)
            .accessibilityLabel(pending ? "Claudia, keputusan menunggu" : "Claudia")
    }
}
