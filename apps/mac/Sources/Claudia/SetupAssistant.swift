import AppKit
import SwiftUI
import ApplicationServices
import CoreGraphics
import ClaudiaKit

@MainActor
final class SetupAssistant: NSWindowController {
    init(model: AppModel) {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 860, height: 600),
                              styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Selamat datang di Claudia"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: SetupView(app: model).preferredColorScheme(.dark))
        window.center()
        super.init(window: window)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) tidak didukung") }
    func present() { showWindow(nil); window?.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true) }
}

@MainActor
private final class SetupChecks: ObservableObject {
    @Published var health = false
    @Published var claudeInstalled = false
    @Published var claudeLoggedIn = false
    @Published var accessibility = false
    @Published var screenCapture = false
    @Published var tailscale: URL?
    @Published var message: String?

    func poll(step: Int) async {
        while !Task.isCancelled {
            if step == 3 {
                let port = (try? AppConfiguration.load().apiPort) ?? 3738
                var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/health")!)
                request.timeoutInterval = 3
                if let (data, response) = try? await URLSession.shared.data(for: request),
                   (response as? HTTPURLResponse)?.statusCode == 200,
                   let status = try? JSONDecoder().decode(Health.self, from: data) { health = status.ok }
                else { health = false }
            }
            if step == 4 {
                let home = FileManager.default.homeDirectoryForCurrentUser.path
                let paths = (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init)
                    + ["\(home)/.local/bin", "\(home)/.claude/local", "/opt/homebrew/bin", "/usr/local/bin"]
                claudeInstalled = paths.contains { FileManager.default.isExecutableFile(atPath: $0 + "/claude") }
                if let doctor: Doctor = try? await DaemonClient.get("api/doctor") {
                    claudeLoggedIn = doctor.checks.contains { $0.id == "claude-login" && $0.status == "ok" }
                } else { claudeLoggedIn = false }
            }
            if step == 5 {
                accessibility = AXIsProcessTrusted()
                screenCapture = CGPreflightScreenCaptureAccess()
            }
            if step == 7 {
                let candidates = [URL(fileURLWithPath: "/Applications/Tailscale.app"),
                                  FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications/Tailscale.app")]
                tailscale = candidates.first { FileManager.default.fileExists(atPath: $0.path) }
                    ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: "io.tailscale.ipn.macos")
                    ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: "io.tailscale.ipn.macsys")
            }
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
        }
    }

    func requestAccessibility() {
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        accessibility = AXIsProcessTrustedWithOptions(options)
    }

    func requestScreenCapture() { screenCapture = CGRequestScreenCaptureAccess() }

    func openClaude() {
        do {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent("claudia-login-\(UUID().uuidString)")
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                    attributes: [.posixPermissions: 0o700])
            let file = directory.appendingPathComponent("Login Claude.command")
            let script = "#!/bin/zsh\nexport PATH=\"$HOME/.local/bin:$HOME/.claude/local:/opt/homebrew/bin:/usr/local/bin:$PATH\"\ntrap 'rm -f -- \"$0\"; rmdir -- \"${0:h}\"' EXIT\nclaude\n"
            guard FileManager.default.createFile(atPath: file.path, contents: Data(script.utf8),
                                                  attributes: [.posixPermissions: 0o700]) else { throw ClientError.unavailable }
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            task.arguments = ["-a", "Terminal", file.path]
            try task.run()
        } catch { message = "Terminal belum terbuka. Buka Terminal dan jalankan claude sendiri." }
    }
}

private struct SetupView: View {
    @ObservedObject var app: AppModel
    @StateObject private var checks = SetupChecks()
    @State private var step = 1
    @State private var greetingDrawn = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let titles = ["Halo, saya Claudia", "Mari berkenalan", "Siapkan mesin", "Hubungkan Claude Code",
                          "Izinkan saya membantu", "Mac yang selalu siap", "Bawa Claudia bersamamu", "Pilih tempat mengobrol",
                          "Lindungi ruang kerjamu", PrivacySummary.title, "Ceritakan pekerjaanmu"]

    var body: some View {
        ZStack {
            Starfield()
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    ClaudiaLogoMark(size: 26)
                    Text("CLAUDIA")
                        .font(.system(size: 16, weight: .semibold))
                        .tracking(2.4)
                        .foregroundStyle(ClaudiaTokens.star)
                    Spacer()
                    Text("\(step) dari \(titles.count)")
                        .font(.system(size: 13).monospacedDigit())
                        .foregroundStyle(ClaudiaTokens.textSecondary)
                }.padding(.bottom, 28)
                Text(titles[step - 1])
                    .font(.system(size: 34, weight: .semibold))
                    .foregroundStyle(ClaudiaTokens.textPrimary)
                    .padding(.bottom, 20)
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) { content }
                        .font(.system(size: 16))
                        .foregroundStyle(ClaudiaTokens.textPrimary)
                        .lineSpacing(4)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }.scrollIndicators(.hidden)
                if let message = checks.message ?? app.errorMessage {
                    Text(message)
                        .font(.system(size: 13))
                        .foregroundStyle(ClaudiaTokens.gold300)
                        .padding(.top, 10)
                }
                Divider()
                    .overlay(ClaudiaTokens.lineFaint)
                    .padding(.vertical, 18)
                HStack {
                    if step > 1 {
                        Button("Kembali") { step -= 1 }
                            .buttonStyle(.plain)
                            .foregroundStyle(ClaudiaTokens.textPrimary)
                            .padding(.trailing, 14)
                    }
                    Button("Lewati untuk sekarang") { advance(skipping: true) }
                        .buttonStyle(.plain)
                        .foregroundStyle(ClaudiaTokens.textSecondary)
                    Spacer()
                    Button {
                        advance(skipping: false)
                    } label: {
                        Text("Lanjutkan")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(ClaudiaTokens.textOnTeal)
                            .padding(.horizontal, 18)
                            .padding(.vertical, 9)
                            .background(ClaudiaTokens.teal500, in: Capsule())
                            .overlay(Capsule().stroke(Color.white.opacity(0.24), lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .keyboardShortcut(.defaultAction)
                }
                Text("Claudia by a.f.b.a")
                    .font(.system(size: 11))
                    .foregroundStyle(ClaudiaTokens.textMuted)
                    .padding(.top, 12)
            }.padding(.horizontal, 52).padding(.top, 48).padding(.bottom, 32)
        }.frame(width: 860, height: 600)
            .task(id: step) { await checks.poll(step: step) }
    }

    @ViewBuilder private var content: some View {
        switch step {
        case 1:
            HaloWord().trim(from: 0, to: greetingDrawn || reduceMotion ? 1 : 0)
                .stroke(ClaudiaTokens.star, style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
                .frame(width: 220, height: 86).accessibilityHidden(true)
                .onAppear { withAnimation(reduceMotion ? nil : .easeOut(duration: 1.4)) { greetingDrawn = true } }
            Text("halo · hello · sugeng rawuh · wilujeng sumping · مرحبًا").foregroundStyle(ClaudiaTokens.textSecondary)
            Text("Saya membantu mengurus pekerjaanmu dari Mac ini. Kita siapkan beberapa hal, satu per satu.")
            Text("Semua langkah boleh dilewati. Kamu bisa kembali lewat menu Claudia.").foregroundStyle(ClaudiaTokens.textSecondary)
        case 2:
            Text("Kita akan memakai Bahasa Indonesia.")
            Text("Isi nama pemilik di Pengaturan agar semua persona mengenalmu. Pengaturanmu tersimpan di Mac ini; apa saja yang dikirim ke AI dijelaskan di langkah \(titles.count - 1).").foregroundStyle(.secondary)
            action("Isi nama di Pengaturan", symbol: "person.crop.circle") { app.openMain("/mesin/pengaturan") }
        case 3:
            Text("Claudia bekerja lewat dua layanan lokal: mesin otomasi dan ruang kerja. Keduanya hanya menerima sambungan dari Mac ini.")
            status("Mesin Claudia", ready: checks.health)
            Text(app.serviceStatus).foregroundStyle(.secondary)
            HStack {
                action(app.changingServices ? "Menyiapkan…" : "Aktifkan layanan Claudia", symbol: "power") { app.registerServices() }
                    .disabled(app.changingServices)
                action("Buka Item Masuk", symbol: "gearshape") { BackgroundServices.openSettings() }
            }
            Text("Bundle tanpa runtime memakai layanan yang sudah dipasang dari Terminal. Pemeriksaan mesin diperbarui otomatis.").foregroundStyle(.secondary)
        case 4:
            Text("Claude Code memakai akun Claude milikmu. Login dilakukan sendiri di Terminal dan browser.")
            status("Claude Code ditemukan", ready: checks.claudeInstalled)
            status("Login Claude terdeteksi", ready: checks.claudeLoggedIn)
            HStack {
                action("Login di Terminal", symbol: "terminal") { checks.openClaude() }
                action("Panduan pemasangan", symbol: "arrow.up.right") { external("https://code.claude.com/docs/en/setup") }
            }
        case 5:
            Text("Izin ini membantu otomasi memakai aplikasi di Mac. macOS mungkin meminta kamu membuka ulang Claudia setelah memberi izin.")
            HStack { status("Accessibility", ready: checks.accessibility); Spacer(); Button("Beri izin") { checks.requestAccessibility() } }
            HStack { status("Perekaman layar", ready: checks.screenCapture); Spacer(); Button("Beri izin") { checks.requestScreenCapture() } }
            action("Buka pengaturan Berbagi Layar", symbol: "display.2") {
                external("x-apple.systempreferences:com.apple.Sharing-Settings.extension")
            }
            Text("Aktifkan Berbagi Layar sendiri bila kamu ingin mengakses Mac dari perangkat lain.").foregroundStyle(.secondary)
        case 6:
            Text("Agar jadwal berjalan, Mac perlu tetap menyala dan terhubung ke internet.")
            Text("Pemilik dapat menjalankan perintah berikut di Terminal. Perintah ini meminta kata sandi administrator dan mengubah pengaturan tidur Mac.").foregroundStyle(.secondary)
            command("sudo pmset -a sleep 0 disksleep 0 womp 1")
            Text("Claudia tidak menjalankan perintah ini secara otomatis.").foregroundStyle(.secondary)
        case 7:
            Text("Tailscale memberi jalan pribadi untuk membuka Claudia dari HP atau laptop.")
            status("Tailscale ditemukan", ready: checks.tailscale != nil)
            if let tailscale = checks.tailscale { action("Buka Tailscale", symbol: "network") { NSWorkspace.shared.open(tailscale) } }
            else { action("Unduh Tailscale", symbol: "arrow.up.right") { external("https://tailscale.com/download/mac") } }
            Text("Setelah login Tailscale, jalankan sendiri di Terminal:").foregroundStyle(.secondary)
            command("tailscale serve --bg \((try? AppConfiguration.load().webPort) ?? 3737)")
        case 8:
            Text("Pilih Telegram atau WhatsApp untuk menerima laporan dan mengambil keputusan dari percakapan.")
            Text("Untuk WhatsApp, siapkan HP dengan nomor khusus lalu pindai kode yang tampil di Claudia. Token Telegram juga diisi di ruang kerja.").foregroundStyle(.secondary)
            HStack {
                action("Sambungkan WhatsApp", symbol: "qrcode") { app.openMain("/pengaturan#kanal") }
                action("Atur Telegram", symbol: "paperplane") { app.openMain("/pengaturan#kanal") }
            }
        case 9:
            Text("Buat PIN untuk melindungi ruang kerja saat dibuka melalui browser.")
            Text("Jika PIN sudah dibuat, kamu dapat menggantinya di Pengaturan. Aplikasi di Mac ini memakai sesi lokal yang tepercaya.").foregroundStyle(.secondary)
            action("Buka pengaturan PIN", symbol: "lock") { app.openMain("/login") }
            action("Ganti PIN yang sudah ada", symbol: "key") { app.openMain("/mesin/pengaturan") }
        case 10:
            Text(PrivacySummary.intro)
            HStack(alignment: .top, spacing: 16) {
                privacyList(PrivacySummary.staysTitle, PrivacySummary.stays, tint: ClaudiaTokens.teal300)
                privacyList(PrivacySummary.sentTitle, PrivacySummary.sent, tint: ClaudiaTokens.gold300)
            }
            Text(PrivacySummary.limit).foregroundStyle(ClaudiaTokens.textSecondary)
            action("Baca selengkapnya di Pengaturan", symbol: "hand.raised") { app.openMain("/pengaturan#privasi") }
        default:
            Text("Pekerjaan apa yang ingin kamu serahkan lebih dulu?")
            Text("Kita akan membuat persona pertamamu: peran yang mengenal pekerjaan, aturan, dan caramu bekerja.").foregroundStyle(.secondary)
            action("Buat persona pertama", symbol: "sparkles") { app.openMain("/persona-baru") }
        }
    }

    private func status(_ title: String, ready: Bool) -> some View {
        Label(ready ? "\(title) · siap" : "\(title) · belum siap", systemImage: ready ? "checkmark.circle.fill" : "circle")
            .foregroundStyle(ready ? ClaudiaTokens.teal300 : ClaudiaTokens.textSecondary)
    }
    private func privacyList(_ title: String, _ items: [String], tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(tint)
            ForEach(items, id: \.self) { item in
                Text("• \(item)").font(.system(size: 14)).foregroundStyle(ClaudiaTokens.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(ClaudiaTokens.panelBg, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(ClaudiaTokens.panelBorder, lineWidth: 1))
    }
    private func action(_ title: String, symbol: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) { Label(title, systemImage: symbol) }.controlSize(.large)
    }
    private func command(_ value: String) -> some View {
        HStack(alignment: .top, spacing: 16) {
            Text(value)
                .font(.system(size: 13, design: .monospaced))
                .foregroundStyle(ClaudiaTokens.textPrimary)
                .textSelection(.enabled)
            Spacer()
            Button("Salin") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(value, forType: .string) }
        }
        .padding(14)
        .background(ClaudiaTokens.panelBg, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(ClaudiaTokens.panelBorder, lineWidth: 1))
    }
    private func external(_ value: String) { if let url = URL(string: value) { NSWorkspace.shared.open(url) } }
    private func advance(skipping: Bool) {
        if skipping {
            var skipped = UserDefaults.standard.array(forKey: "setupSkippedSteps") as? [Int] ?? []
            if !skipped.contains(step) { skipped.append(step) }
            UserDefaults.standard.set(skipped, forKey: "setupSkippedSteps")
        }
        if step < titles.count { step += 1 }
        else { app.finishSetup(openPersona: !skipping) }
    }
}

private struct Starfield: View {
    var body: some View {
        Canvas { context, size in
            context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(ClaudiaTokens.space0))
            let horizon = Gradient(colors: [ClaudiaTokens.space2.opacity(0.65), ClaudiaTokens.space0.opacity(0)])
            context.fill(
                Path(CGRect(origin: .zero, size: size)),
                with: .radialGradient(
                    horizon,
                    center: CGPoint(x: size.width * 0.5, y: size.height * 1.05),
                    startRadius: 20,
                    endRadius: size.width * 0.65
                )
            )
            for index in 0..<95 {
                let x = CGFloat((index * 163 + 41) % 859) / 860 * size.width
                let y = CGFloat((index * 97 + 23) % 599) / 600 * size.height
                let radius: CGFloat = index % 9 == 0 ? 1.3 : 0.6
                context.fill(Path(ellipseIn: CGRect(x: x, y: y, width: radius * 2, height: radius * 2)),
                             with: .color(ClaudiaTokens.textPrimary.opacity(index % 3 == 0 ? 0.45 : 0.16)))
            }
        }.ignoresSafeArea().allowsHitTesting(false).accessibilityHidden(true)
    }
}

/// A short handwritten greeting, drawn once; no continuously animated background.
private struct HaloWord: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 5, y: 65))
        path.addCurve(to: CGPoint(x: 35, y: 8), control1: CGPoint(x: 30, y: 34), control2: CGPoint(x: 52, y: -8))
        path.addCurve(to: CGPoint(x: 15, y: 75), control1: CGPoint(x: 14, y: 24), control2: CGPoint(x: 20, y: 57))
        path.addCurve(to: CGPoint(x: 55, y: 61), control1: CGPoint(x: 50, y: 8), control2: CGPoint(x: 40, y: 80))
        path.addCurve(to: CGPoint(x: 95, y: 43), control1: CGPoint(x: 77, y: 12), control2: CGPoint(x: 99, y: 30))
        path.addCurve(to: CGPoint(x: 65, y: 70), control1: CGPoint(x: 81, y: 88), control2: CGPoint(x: 57, y: 84))
        path.addCurve(to: CGPoint(x: 100, y: 42), control1: CGPoint(x: 56, y: 44), control2: CGPoint(x: 89, y: 25))
        path.addCurve(to: CGPoint(x: 110, y: 74), control1: CGPoint(x: 86, y: 83), control2: CGPoint(x: 97, y: 81))
        path.addCurve(to: CGPoint(x: 148, y: 9), control1: CGPoint(x: 162, y: 19), control2: CGPoint(x: 166, y: -12))
        path.addCurve(to: CGPoint(x: 138, y: 74), control1: CGPoint(x: 122, y: 41), control2: CGPoint(x: 114, y: 85))
        path.addCurve(to: CGPoint(x: 186, y: 43), control1: CGPoint(x: 167, y: 62), control2: CGPoint(x: 173, y: 22))
        path.addCurve(to: CGPoint(x: 160, y: 74), control1: CGPoint(x: 205, y: 74), control2: CGPoint(x: 162, y: 98))
        path.addCurve(to: CGPoint(x: 186, y: 43), control1: CGPoint(x: 142, y: 53), control2: CGPoint(x: 174, y: 29))
        path.addCurve(to: CGPoint(x: 215, y: 53), control1: CGPoint(x: 186, y: 61), control2: CGPoint(x: 204, y: 63))
        return path.applying(CGAffineTransform(scaleX: rect.width / 220, y: rect.height / 86))
    }
}
