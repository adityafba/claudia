import Foundation

/// Ringkasan privasi untuk asisten penyiapan (ADR-15). Versi lengkapnya ada di ruang kerja:
/// Pengaturan → Keamanan (sumber teks: packages/core/src/privacy.ts). Ringkasan ini ditanam di aplikasi
/// karena langkah penyiapan bisa tampil sebelum mesin Claudia berjalan.
/// Aturan menulisnya sama: jangan pernah menyatakan semua data tetap di Mac.
public enum PrivacySummary {
    public static let title = "Yang tetap di Mac, yang dikirim ke AI"
    public static let intro = "Claudia berjalan di Mac ini, tetapi yang berpikir adalah Claude, layanan AI milik Anthropic. "
        + "Supaya Claude bisa bekerja, sebagian isi pekerjaanmu dikirim ke Anthropic lewat internet untuk diproses."
    public static let staysTitle = "Tetap di Mac ini"
    public static let stays = [
        "Password situs. Kamu selalu login sendiri.",
        "Sesi login browser, PIN, dan kunci kanal chat.",
        "Database, riwayat kerja, log, dan cadangan.",
        "Dokumen Arsip yang kamu tandai \"Jangan kirim ke AI\".",
    ]
    public static let sentTitle = "Dikirim ke Claude (Anthropic) untuk diproses"
    public static let sent = [
        "Perintah dan pesanmu, termasuk dari Telegram atau WhatsApp.",
        "Aturan dan ingatan persona yang sedang bekerja.",
        "Dokumen dan halaman situs yang dibuka kru saat bekerja, termasuk data yang tampil di sana.",
    ]
    public static let limit = "Pagar Claudia mengurangi risiko, bukan jaminan. Yang sudah dikirim tidak bisa ditarik kembali."
}
