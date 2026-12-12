import Testing
@testable import ClaudiaKit

struct PrivacySummaryTests {
    @Test func testSummaryIsHonestAboutWhatLeavesTheMac() {
        let all = ([PrivacySummary.title, PrivacySummary.intro, PrivacySummary.limit, PrivacySummary.staysTitle, PrivacySummary.sentTitle]
            + PrivacySummary.stays + PrivacySummary.sent).joined(separator: " ")
        #expect(PrivacySummary.intro.contains("Anthropic"))
        #expect(PrivacySummary.intro.contains("dikirim"))
        #expect(PrivacySummary.sent.count >= 3)
        #expect(PrivacySummary.stays.contains { $0.contains("Jangan kirim ke AI") })
        #expect(PrivacySummary.limit.contains("bukan jaminan"))
        // Klaim berlebihan yang dulu ada di layar penyiapan tidak boleh kembali.
        for claim in ["semua data tetap", "semua data tersimpan", "Data dan pengaturanmu tersimpan di Mac ini", "tidak ada data yang dikirim"] {
            #expect(!all.localizedCaseInsensitiveContains(claim))
        }
    }
}
