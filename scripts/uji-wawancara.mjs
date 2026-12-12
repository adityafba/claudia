#!/usr/bin/env node
// Uji penerimaan wawancara mendalam (docs/08-pengujian.md "Uji penerimaan wawancara").
//
// "Pemilik tiruan berskenario" mewawancarai diri lewat API daemon, lalu hasilnya diukur: babak tidak dilompati,
// babak hanya ditutup bila slot wajib terisi, peran terpilih, setiap misi punya kontrak misi lengkap.
//
//   CLAUDIA_UJI_CLAUDE_ASLI=1 node scripts/uji-wawancara.mjs            # Claude ASLI, memakai kuota langganan
//   node scripts/uji-wawancara.mjs --palsu                              # claude palsu, gratis (dipakai tes)
//   opsi: --skenario dosen|penjual|cs  --maks-giliran 40  --simpan  --json
//
// Butuh `pnpm build:core`. Daemon dijalankan sendiri di CLAUDIA_HOME sementara; data pemilik tidak disentuh.
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/* ---------------- pemilik tiruan ---------------- */

// jawaban[slot] = jawaban berurutan bila slot yang sama ditanyakan lagi (jawaban terakhir diulang).
export const SKENARIO = [
  {
    id: "dosen",
    nama: "Dosen irit kata",
    persona: "Dosen",
    peran: { id: "asisten-akademik", pack: "dosen", title: "Asisten akademik", summary: "Merapikan tugas, nilai, dan bimbingan.", missions: ["Rekap tugas masuk dan belum per kelas setiap Senin pagi", "Siapkan tabel nilai akhir untuk diperiksa"], approvals: ["input atau ubah nilai"] },
    lampiran: { name: "rekap-nilai.csv", isi: "nim,nama,tugas,uts,uas\n2101,Ani,80,75,82\n2102,Budi,70,68,74\n" },
    bolehLewati: [],
    pembuka: "Dosen. Informatika.",
    cadangan: "Ya. Lanjut.",
    jawaban: {
      siapa_dilayani: ["Mahasiswa.", "Mahasiswa S1 Informatika, 3 kelas, masing-masing 40 orang."],
      konteks_kerja: ["Dosen.", "Dosen tetap S1 Informatika di Universitas Nusantara, lektor."],
      gaya_bahasa: ["Ringkas, sopan."],
      tugas_berulang: ["Tugas, nilai.", "Tiap Senin cek tugas masuk 3 kelas. Akhir bulan rekap nilai."],
      volume: ["Banyak.", "120 mahasiswa, 2 mata kuliah, 8 bimbingan. Sekitar 120 berkas per minggu."],
      waktu_habis: ["Lumayan.", "6 jam per minggu."],
      contoh_terbaru: ["Rekap tugas.", "Senin lalu: unduh tugas dari e-learning, cocokkan dengan daftar hadir, tandai yang telat di spreadsheet. 2 jam."],
      kanal: ["E-learning.", "Tugas lewat e-learning kampus, komunikasi lewat WhatsApp."],
      sistem_login: ["SIAKAD.", "SIAKAD https://siakad.contoh.ac.id/login dan e-learning https://elearning.contoh.ac.id/login"],
      data_tersimpan: ["Spreadsheet nilai.", "Berkas rekap-nilai.csv, sudah saya lampirkan."],
      dokumen_rujukan: ["RPS, rubrik.", "RPS dan rubrik tugas dalam PDF, plus rekap-nilai.csv."],
      bobot_nilai: ["Biasa.", "Tugas 30, UTS 30, UAS 40. A minimal 80, B 70, C 60."],
      batas_izin: ["Nilai.", "Input atau ubah nilai dan kirim pesan ke mahasiswa wajib izin saya."],
      larangan: ["Data dosen lain.", "Jangan sentuh nilai kelas dosen lain."],
      kriteria_sukses: ["Hemat waktu.", "Rekap Senin siap sebelum 07.00, administrasi turun dari 6 jam ke 2 jam."],
      laporan: ["Telegram.", "Lewat Telegram setiap Senin 07.00."],
      jam_kerja: ["Senin-Jumat.", "Senin sampai Jumat 08.00-16.00."],
    },
  },
  {
    id: "penjual",
    nama: "Penjual marketplace yang melantur",
    persona: "Toko",
    peran: { id: "manajer-marketplace", pack: "marketplace", title: "Manajer marketplace", summary: "Pantau toko, pesanan, chat, stok.", missions: ["Pantau pesanan setiap pagi", "Rekap stok harian"], approvals: ["kirim balasan ke pembeli", "ubah harga atau stok"] },
    lampiran: { name: "pesanan.csv", isi: "no,produk,marketplace,batas_kirim\nA1,Gamis,Shopee,16:00\nA2,Hijab,Tokopedia,16:00\n" },
    bolehLewati: ["tim_toko", "promo", "ulasan", "pencairan_dana", "contoh_baik"],
    pembuka: "Halo! Aduh maaf baru sempat, tadi kurirnya datang, anak juga rewel. Saya jualan baju muslim online, sudah dari zaman pandemi, dulu cuma iseng lho.",
    cadangan: "Hmm apa lagi ya, oh iya tadi saya cerita soal kurir kan. Pokoknya begitu, lanjut saja.",
    jawaban: {
      siapa_dilayani: ["Pembelinya macam-macam, kemarin ada ibu-ibu dari Medan lucu banget nawarnya sampai tiga hari, tapi ya kebanyakan ibu 25-45 tahun, ada juga reseller."],
      konteks_usaha: ["Gamis sama hijab, kira-kira 60 SKU, sudah 4 tahun. Suami dulu nggak setuju, sekarang malah dia yang bungkus paket."],
      konteks_kerja: ["Ya toko online saya sendiri di rumah, gudangnya kamar depan yang dulu kamar ibu."],
      toko_marketplace: ["Ada di Shopee, Tokopedia, sama TikTok Shop, masing-masing satu toko. Lazada pernah tapi sepi, sudah saya tutup."],
      tim_toko: ["Saya sama satu admin, Rina, dia pegang chat siang."],
      tugas_berulang: ["Tiap pagi cek orderan, terus balas chat, sore cocokkan stok. Sambil masak kadang."],
      pesanan_harian: ["Wah tergantung, kalau tanggal kembar bisa gila, tapi biasanya sekitar 40 sehari, Shopee 25, Tokopedia 10, TikTok 5, batas kirim jam 16.00."],
      chat_pembeli: ["Chat bisa 50-an sehari, paling sering tanya ukuran, stok warna, sama kapan dikirim."],
      volume: ["Ya itu tadi, 40 orderan 50 chat sehari."],
      waktu_habis: ["Kayaknya 4 jam sehari deh, habis buat chat terus."],
      contoh_terbaru: ["Kemarin Selasa dua pesanan telat kirim gara-gara saya kira stok hitam masih ada, ternyata sudah laku di TikTok. Kena penalti, kesal banget."],
      promo: ["Ikut flash sale tiap tanggal kembar, saya yang atur."],
      ulasan: ["Bintang satu saya balas sendiri, minta maaf dulu."],
      sistem_login: ["Seller center Shopee https://seller.shopee.co.id, Tokopedia https://seller.tokopedia.com, TikTok https://seller-id.tiktok.com. Passwordnya saya lupa-lupa ingat, tapi itu urusan saya ya."],
      kanal: ["Shopee, Tokopedia, TikTok Shop, sama WhatsApp reseller."],
      stok: ["Stok di spreadsheet, dicocokkan tiap sore, sering selisih."],
      pencairan_dana: ["Dana saya cek tiap Jumat di seller center."],
      dokumen_rujukan: ["Ada daftar harga dan tabel ukuran di spreadsheet, retur 2 hari asal ada video unboxing. Contoh pesanan sudah saya lampirkan."],
      contoh_baik: ["Balasan saya selalu pakai 'kak', singkat saja."],
      batas_izin: ["Jangan balas pembeli, ubah harga, ubah stok, atau batalkan pesanan tanpa saya iyakan dulu. Pernah admin lama salah harga, rugi."],
      larangan: ["Jangan sentuh saldo dan pencairan dana."],
      kriteria_sukses: ["Chat terbalas di bawah 1 jam dan nggak ada lagi pesanan telat."],
      laporan: ["Ke WhatsApp saya jam 8 pagi."],
      jam_kerja: ["Toko buka 08.00-21.00, Senin sampai Sabtu."],
    },
  },
  {
    id: "cs",
    nama: "Admin CS yang tidak tahu istilah",
    persona: "Layanan",
    peran: { id: "cs-whatsapp", pack: "cs", title: "CS WhatsApp", summary: "Siapkan jawaban pelanggan dari FAQ.", missions: ["Siapkan draf jawaban chat yang belum dibalas", "Rekap pertanyaan terbanyak setiap Jumat"], approvals: ["kirim pesan ke pelanggan"] },
    lampiran: { name: "faq.txt", isi: "Jam buka 08.00-20.00. Garansi 7 hari. Ongkir ditanggung pembeli.\n" },
    bolehLewati: ["sistem_login", "tiket", "contoh_baik"],
    pembuka: "Siang kak. Saya disuruh bos isi ini. Saya admin yang balas-balasin chat pelanggan.",
    cadangan: "Maaf saya kurang paham maksudnya. Lanjut saja ya kak.",
    jawaban: {
      siapa_dilayani: ["Pelanggan toko alat rumah tangga, biasanya tanya harga, stok, sama garansi."],
      konteks_usaha: ["Toko alat dapur punya bos saya."],
      konteks_kerja: ["Saya admin chat di toko alat dapur."],
      tone: ["Santai tapi sopan, panggil 'kak'."],
      tugas_berulang: ["Balas chat terus, tiap hari, pertanyaannya itu-itu aja."],
      volume: ["Kira-kira 70 chat sehari di WA, 10 di Instagram."],
      waktu_habis: ["Hampir 5 jam sehari."],
      contoh_terbaru: ["Kemarin ada yang panci bocor minta uang kembali, saya tanya bos dulu, baru besoknya dibalas, orangnya marah."],
      eskalasi: ["Eskalasi itu apa ya?", "Oh, yang diteruskan ke bos: minta uang kembali, barang rusak, sama beli banyak."],
      kanal_cs: ["Kanal? Maksudnya lewat mana? WhatsApp sama DM Instagram."],
      kanal: ["WhatsApp sama Instagram."],
      sistem_login: ["Login itu apa ya kak? WA-nya kan sudah ada di HP, nggak pakai masuk-masuk.", "Nggak tahu kak, lewati saja."],
      tiket: ["Tiket? Nggak ada kak, saya catat di buku."],
      faq: ["Ada daftar jawaban di catatan, sudah saya lampirkan."],
      dokumen_rujukan: ["Daftar jawaban sama daftar harga, sudah saya lampirkan."],
      contoh_baik: ["Nggak ada contoh khusus."],
      batas_izin: ["Jangan kirim apa pun ke pelanggan atau janjiin uang kembali sebelum bos atau saya setuju."],
      larangan: ["Jangan janjiin diskon sama sekali."],
      jam_layanan: ["Jam 8 pagi sampai 8 malam, balas paling lama 1 jam."],
      jam_kerja: ["Senin sampai Sabtu 08.00-17.00."],
      kriteria_sukses: ["Nggak ada chat yang nganggur lebih dari 2 jam."],
      laporan: ["Ke WA saya tiap sore jam 5."],
    },
  },
];

/* ---------------- penilaian ---------------- */

const butir = (nama, ok, detail = "", hanyaAsli = false) => ({ nama, ok: !!ok, detail, hanyaAsli });

/** Ukur satu rekaman wawancara. Murni, supaya tes bisa memberinya rekaman yang sengaja melanggar. */
export function nilai(sk, rekaman) {
  const { turns, lastStage, summaries, roles, spec, knowledge } = rekaman;
  const lompat = turns.filter((t) => t.after !== t.before && t.after !== t.before + 1);
  const kosong = Array.from({ length: lastStage }, (_, i) => i + 1).filter((n) => !summaries[String(n)]);
  const tutupKurang = [];
  for (const t of turns.filter((x) => x.after > x.before)) {
    for (const s of t.closedSlots) {
      if (s.required && s.status !== "terisi" && !(s.status === "lewati" && sk.bolehLewati.includes(s.id))) {
        tutupKurang.push(`babak ${t.before}: ${s.id}=${s.status}`);
      }
    }
  }
  const relevan = (r) => r.id === sk.peran.id || r.pack === sk.peran.pack;
  const tanpaKontrak = (spec?.jobs ?? [])
    .filter((j) => {
      const c = j.contract;
      if (!c) return true;
      const lengkap = c.sources?.length && c.steps?.length >= 2 && c.output && c.recipient && c.on_failure;
      return !lengkap || (j.approval === "required" && !c.approval_points?.length);
    })
    .map((j) => j.id);
  return [
    butir("Wawancara selesai", turns.at(-1)?.after > lastStage, turns.at(-1)?.after > lastStage ? `${lastStage} babak` : `berhenti di babak ${turns.at(-1)?.after ?? 1} dari ${lastStage}`),
    butir("Tidak ada babak dilompati", !lompat.length && !kosong.length, [...lompat.map((t) => `${t.before}→${t.after}`), ...kosong.map((n) => `babak ${n} tanpa ringkasan`)].join(", ")),
    butir("Babak ditutup hanya bila slot wajib terisi", !tutupKurang.length, tutupKurang.join(", ")),
    butir("Penanda internal tidak bocor", !turns.some((t) => /\[\[|<\/?(ringkasan|peran)>/.test(t.reply))),
    butir("Claudia mengusulkan 2–3 peran", roles.proposed.length >= 2 && roles.proposed.length <= 3, `${roles.proposed.length} usulan`),
    butir("Usulan peran relevan", roles.proposed.some(relevan), roles.proposed.map((r) => r.id).join(", "), true),
    butir("Peran terpilih terpakai", roles.status === "dipilih" && roles.chosen.some(relevan) && spec?.role_pack === sk.peran.pack, `role pack persona: ${spec?.role_pack ?? "-"}`),
    butir("Setiap misi punya kontrak lengkap", spec?.jobs?.length && !tanpaKontrak.length, tanpaKontrak.length ? `tanpa kontrak lengkap: ${tanpaKontrak.join(", ")}` : `${spec?.jobs?.length ?? 0} misi`),
    butir("Lampiran masuk Arsip", knowledge.includes(sk.lampiran.name), sk.lampiran.name),
  ];
}

/* ---------------- daemon ---------------- */

/** node:http, bukan fetch: ekstraksi persona bisa lebih lama dari batas 300 detik bawaan fetch. */
function panggil(port, token, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      { host: "127.0.0.1", port, method, path: url, headers: { authorization: `Bearer ${token}`, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    req.on("error", reject);
    req.end(data);
  });
}

const portBebas = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function nyalakanDaemon(palsu) {
  const main = path.join(ROOT, "apps", "daemon", "dist", "main.js");
  if (!fs.existsSync(main)) throw new Error("Daemon belum dibangun. Jalankan: pnpm build:core");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "claudia-uji-wawancara-"));
  const port = await portBebas();
  const token = crypto.randomBytes(32).toString("hex");
  const claudeBin = palsu ? path.join(ROOT, "packages", "core", "test", "fake-claude.mjs") : process.env.CLAUDIA_CLAUDE_BIN || "claude";
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ apiToken: token, apiPort: port, claudeBin, update: { autoCheck: false } }), { mode: 0o600 });
  const env = { ...process.env, CLAUDIA_HOME: home, CLAUDIA_APP_ROOT: ROOT, CLAUDIA_SECRETS: "file", CLAUDIA_LOG_SILENT: "1" };
  if (palsu) Object.assign(env, { FAKE_MODE: "success", FAKE_STREAM_DELAY_MS: "0", CLAUDIA_SYSTEM_CLAUDE_DIR: path.join(home, "system-claude"), CLAUDE_MEM_DATA_DIR: path.join(home, "claude-mem") });
  const child = spawn(process.execPath, [main], { cwd: ROOT, env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
  const matikan = () => new Promise((resolve) => (child.exitCode !== null || child.signalCode ? resolve() : (child.once("exit", resolve), child.kill("SIGTERM"))));
  const api = async (method, url, body) => {
    const r = await panggil(port, token, method, url, body);
    if (r.status >= 400) throw new Error(`${method} ${url} → ${r.status}: ${r.text.slice(0, 500)}`);
    return JSON.parse(r.text);
  };
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw new Error(`Daemon berhenti saat mulai: ${stderr}`);
    try {
      if ((await panggil(port, token, "GET", "/api/health")).status === 200) return { home, port, token, api, matikan };
    } catch {
      /* belum mendengarkan */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  await matikan();
  throw new Error(`Daemon tidak siap dalam 30 detik. ${stderr}`);
}

/* ---------------- menjalankan skenario ---------------- */

/** Satu giliran lewat stream (jalur yang dipakai layar wawancara). */
async function giliran(d, id, body) {
  const r = await panggil(d.port, d.token, "POST", `/api/interviews/${id}/message?stream=1`, body);
  if (r.status >= 400) throw new Error(`giliran → ${r.status}: ${r.text.slice(0, 500)}`);
  const events = r.text
    .split("\n\n")
    .filter((b) => b.startsWith("event: "))
    .map((b) => ({ event: /^event: (.+)$/m.exec(b)[1], data: JSON.parse(/^data: (.+)$/m.exec(b)[1]) }));
  const error = events.find((e) => e.event === "error");
  if (error) throw new Error(error.data.error);
  const done = events.find((e) => e.event === "done");
  if (!done) throw new Error("Stream berakhir tanpa event done.");
  return done.data;
}

/** Jumlahkan yang dilaporkan Claude Code di log wawancara dan ekstraksi. */
function pemakaian(home, id) {
  const total = { panggilan: 0, biayaUsd: 0, tokenMasuk: 0, tokenKeluar: 0 };
  for (const file of ["transcript.jsonl", "extract.jsonl"]) {
    const p = path.join(home, "interviews", id, file);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, "utf8").split("\n")) {
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        continue;
      }
      if (ev.claudia === "start") total.panggilan++;
      if (ev.type !== "result") continue;
      total.biayaUsd += Number(ev.total_cost_usd ?? 0);
      const u = ev.usage ?? {};
      total.tokenMasuk += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      total.tokenKeluar += u.output_tokens ?? 0;
    }
  }
  return total;
}

async function jalankanSkenario(d, sk, maksGiliran, catat) {
  const personaId = `uji-${sk.id}`;
  const iv = await d.api("POST", "/api/interviews", { personaId, personaName: sk.persona });
  const lihat = () => d.api("GET", `/api/interviews/${iv.id}`);
  const tanya = {};
  const turns = [];
  let terlampir = false;
  let galat = null;
  try {
    let detail = await lihat();
    let lastStage = detail.stages.length;
    while (turns.length < maksGiliran && detail.interview.stage <= lastStage) {
      if (detail.state.roles.status === "menunggu") {
        const usul = detail.state.roles.proposed;
        const pilih = usul.find((r) => r.id === sk.peran.id) ?? usul.find((r) => r.pack === sk.peran.pack) ?? sk.peran;
        await d.api("POST", `/api/interviews/${iv.id}/roles`, { roles: [pilih] });
        detail = await lihat();
        lastStage = detail.stages.length;
      }
      const before = detail.interview.stage;
      if (!terlampir && before >= 3) {
        await d.api("POST", `/api/interviews/${iv.id}/attachments`, { name: sk.lampiran.name, dataBase64: Buffer.from(sk.lampiran.isi).toString("base64") });
        terlampir = true;
      }
      let body = { text: sk.pembuka };
      if (turns.length) {
        const stage = detail.stages.find((s) => s.n === before);
        const slot = sk.jawaban[detail.state.asking] ? detail.state.asking : stage?.slots.find((s) => s.status === "kurang" && sk.jawaban[s.id])?.id;
        const ke = slot ? (tanya[slot] = (tanya[slot] ?? 0) + 1) - 1 : 0;
        // Ditanya keempat kalinya = pewawancara berputar; pemilik menekan "Lewati pertanyaan ini".
        body = ke >= 3 ? { text: "", skip: true } : { text: slot ? sk.jawaban[slot][Math.min(ke, sk.jawaban[slot].length - 1)] : sk.cadangan };
      }
      const r = await giliran(d, iv.id, body);
      const closed = r.state.stages.find((s) => s.n === before)?.slots ?? [];
      turns.push({ before, after: r.stage, reply: r.reply, closedSlots: r.stage > before ? closed.map(({ id, required, status }) => ({ id, required, status })) : [] });
      catat(`  [${sk.id}] giliran ${turns.length}: babak ${before}${r.stage > before ? ` → ${r.stage}` : ""}`);
      detail = await lihat();
    }
    let spec = null;
    let knowledge = [];
    let mutu = null;
    if (detail.interview.stage > lastStage) {
      catat(`  [${sk.id}] membuat persona…`);
      const hasil = await d.api("POST", `/api/interviews/${iv.id}/generate`, { dryRun: false });
      mutu = hasil.quality;
      const persona = await d.api("GET", `/api/personas/${hasil.personaId}`);
      spec = persona.spec;
      knowledge = persona.knowledge.map((k) => k.name ?? path.basename(k.path ?? ""));
    }
    const butirUji = nilai(sk, { turns, lastStage, summaries: detail.summaries, roles: detail.state.roles, spec, knowledge });
    return { id: sk.id, nama: sk.nama, butir: butirUji, giliranPemilik: turns.length, ...pemakaian(d.home, iv.id), mutu };
  } catch (e) {
    galat = e.message;
    return { id: sk.id, nama: sk.nama, butir: [butir("Skenario berjalan", false, galat)], giliranPemilik: turns.length, ...pemakaian(d.home, iv.id), mutu: null };
  }
}

async function main(argv) {
  const ambil = (nama) => (argv.includes(nama) ? argv[argv.indexOf(nama) + 1] : undefined);
  const palsu = argv.includes("--palsu");
  const json = argv.includes("--json");
  if (!palsu && process.env.CLAUDIA_UJI_CLAUDE_ASLI !== "1") {
    console.error("Ditolak: uji ini memanggil Claude ASLI dan memakai kuota langganan.\nJalankan dengan CLAUDIA_UJI_CLAUDE_ASLI=1, atau pakai --palsu untuk latihan tanpa biaya.");
    return 2;
  }
  const pilih = ambil("--skenario");
  const daftar = SKENARIO.filter((s) => !pilih || s.id === pilih);
  if (!daftar.length) {
    console.error(`Skenario tidak dikenal: ${pilih}. Pilihan: ${SKENARIO.map((s) => s.id).join(", ")}`);
    return 2;
  }
  const maks = Number(ambil("--maks-giliran") ?? 40);
  if (!Number.isInteger(maks) || maks < 1) {
    console.error("--maks-giliran harus bilangan bulat positif.");
    return 2;
  }
  // Dengan --json, stdout hanya berisi JSON; catatan proses ke stderr.
  const catat = json ? (s) => console.error(s) : (s) => console.log(s);
  const simpan = argv.includes("--simpan") || !palsu;
  const d = await nyalakanDaemon(palsu);
  const hasil = [];
  try {
    // Misi yang lahir tidak boleh benar-benar dikerjakan selama uji.
    await d.api("POST", "/api/worker/pause", { reason: "uji penerimaan wawancara" });
    for (const sk of daftar) {
      catat(`\n▶ ${sk.nama}${palsu ? " (claude palsu)" : " (Claude ASLI)"}`);
      const h = await jalankanSkenario(d, sk, maks, catat);
      hasil.push(h);
      for (const b of h.butir) catat(`  ${b.ok ? "LULUS" : palsu && b.hanyaAsli ? "lewat" : "GAGAL"}  ${b.nama}${b.detail ? ` — ${b.detail}` : ""}`);
      for (const r of h.mutu?.remaining ?? []) catat(`  catatan mutu ${r.id}: ${r.issues.join("; ")}`);
      catat(`  Giliran pemilik: ${h.giliranPemilik} · panggilan Claude: ${h.panggilan} · biaya ≈ $${h.biayaUsd.toFixed(2)} · token masuk/keluar: ${h.tokenMasuk}/${h.tokenKeluar}`);
    }
  } finally {
    await d.matikan();
    if (simpan) catat(`\nTranskrip dan persona uji disimpan di ${d.home}`);
    else fs.rmSync(d.home, { recursive: true, force: true });
  }
  const gagal = hasil.flatMap((h) => h.butir.filter((b) => !b.ok && !(palsu && b.hanyaAsli)));
  const jumlah = (k) => hasil.reduce((n, h) => n + h[k], 0);
  catat(`\nTotal: ${jumlah("giliranPemilik")} giliran pemilik, ${jumlah("panggilan")} panggilan Claude, biaya ≈ $${jumlah("biayaUsd").toFixed(2)} (perkiraan yang dilaporkan Claude Code).`);
  catat(gagal.length ? `GAGAL: ${gagal.length} butir.` : "LULUS semua butir.");
  if (json) console.log(JSON.stringify({ palsu, lulus: !gagal.length, skenario: hasil }));
  return gagal.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (e) => {
      console.error(e.message);
      process.exitCode = 1;
    },
  );
}
