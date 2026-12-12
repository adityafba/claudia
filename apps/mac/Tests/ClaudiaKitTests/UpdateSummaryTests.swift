import Testing
import Foundation
@testable import ClaudiaKit

struct UpdateSummaryTests {
    @Test func testFormatsAvailableStableAndMainUpdates() {
        let stable = UpdateCheckPayload(
            available: true,
            current: UpdateRelease(version: "0.1.0", commit: "1111111"),
            latest: UpdateRelease(version: "0.2.0", commit: "2222222", ref: "v0.2.0"),
            notes: ["Perbaiki rekap", "Tambah pengaturan"]
        )
        let r1 = UpdateSummary.format(stable)
        #expect(r1.available)
        #expect(r1.statusLine == "Pembaruan tersedia: v0.2.0")
        #expect(r1.notificationTitle == "Pembaruan Claudia tersedia")
        #expect(r1.notificationBody.contains("2 perubahan"))

        let main = UpdateCheckPayload(
            available: true,
            current: UpdateRelease(version: "0.1.0", commit: "1111111"),
            latest: UpdateRelease(version: "0.1.0", commit: "abcdef123456", ref: "main"),
            notes: []
        )
        let r2 = UpdateSummary.format(main)
        #expect(r2.available)
        #expect(r2.statusLine == "Pembaruan tersedia: main (abcdef1)")
    }

    @Test func testFormatsUpToDateAndErrorAndSettingsAnchorAllowed() {
        let upToDate = UpdateCheckPayload(
            available: false,
            current: UpdateRelease(version: "0.1.0", commit: "1111111")
        )
        let r1 = UpdateSummary.format(upToDate)
        #expect(!r1.available)
        #expect(r1.statusLine == "Claudia sudah terbaru (v0.1.0)")

        let failed = UpdateCheckPayload(
            available: false,
            current: UpdateRelease(version: "0.1.0", commit: "1111111"),
            error: "Tidak tersambung ke internet."
        )
        let r2 = UpdateSummary.format(failed)
        #expect(!r2.available)
        #expect(r2.statusLine == "Pembaruan: Tidak tersambung ke internet.")

        #expect(WebPolicy.isLocal(URL(string: "http://127.0.0.1:3737/pengaturan#pembaruan")!, port: 3737))
    }
}
