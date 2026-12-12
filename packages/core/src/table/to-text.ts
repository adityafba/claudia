/**
 * Dipanggil knowledge.ts lewat proses anak (spawnSync) supaya ekstraksi teks Arsip tetap sinkron seperti pdftotext.
 * Mencetak setiap lembar sebagai CSV; galat ke stderr dengan kode keluar 1.
 */
import { readSheets, sheetsToText } from "./index.js";

const file = process.argv[2];
if (!file) {
  process.stderr.write("berkas tidak disebut\n");
  process.exit(2);
}
try {
  process.stdout.write(sheetsToText(await readSheets(file)));
} catch (e) {
  process.stderr.write(`${(e as Error).message}\n`);
  process.exit(1);
}
