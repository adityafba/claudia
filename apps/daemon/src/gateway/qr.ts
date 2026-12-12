import zlib from "node:zlib";

/**
 * Pembuat kode QR kecil (ISO/IEC 18004): mode byte, koreksi L, versi 1–40, keluaran PNG.
 * Ditulis sendiri karena Baileys tidak membawa pustaka QR dan kode pairing tidak boleh keluar dari Mac ini.
 * Hasilnya sudah diuji dengan pembaca QR bawaan macOS (CIDetector); tes menyimpan sidik jarinya.
 */

// Koreksi L: codeword ECC per blok dan jumlah blok, indeks = versi - 1.
const ECC_LEN = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25];

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Jumlah modul yang tersedia untuk data + ECC pada satu versi. */
function rawModules(v: number): number {
  let r = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    r -= (25 * a - 10) * a - 55;
    if (v >= 7) r -= 36;
  }
  return r;
}

/** Perkalian di GF(256) dengan polinomial 0x11D. */
function mul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

/** Reed-Solomon: sisa pembagian data oleh polinomial generator berderajat `len`. */
function reedSolomon(data: number[], len: number): number[] {
  const divisor = new Array<number>(len).fill(0);
  divisor[len - 1] = 1;
  for (let i = 0, root = 1; i < len; i++, root = mul(root, 2)) {
    for (let j = 0; j < len; j++) divisor[j] = mul(divisor[j]!, root) ^ (divisor[j + 1] ?? 0);
  }
  const rest = new Array<number>(len).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift()!;
    rest.push(0);
    divisor.forEach((c, i) => (rest[i]! ^= mul(c, factor)));
  }
  return rest;
}

/** Data → codeword terjalin (data + ECC) beserta versinya. */
function codewords(text: string): { version: number; bytes: number[] } {
  const input = Buffer.from(text, "utf8");
  const capacity = (v: number) => (Math.floor(rawModules(v) / 8) - ECC_LEN[v - 1]! * BLOCKS[v - 1]!) * 8;
  const countBits = (v: number) => (v < 10 ? 8 : 16);
  let version = 1;
  while (4 + countBits(version) + input.length * 8 > capacity(version)) {
    if (++version > 40) throw new Error("Teks terlalu panjang untuk kode QR.");
  }
  const bits: number[] = [];
  const push = (value: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(4, 4);
  push(input.length, countBits(version));
  for (const b of input) push(b, 8);
  push(0, Math.min(4, capacity(version) - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity(version); pad ^= 0xec ^ 0x11) push(pad, 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));

  const blockCount = BLOCKS[version - 1]!;
  const eccLen = ECC_LEN[version - 1]!;
  const total = Math.floor(rawModules(version) / 8);
  const shortCount = blockCount - (total % blockCount);
  const shortData = Math.floor(total / blockCount) - eccLen;
  const blocks: { data: number[]; ecc: number[] }[] = [];
  for (let i = 0, at = 0; i < blockCount; i++) {
    const part = data.slice(at, (at += shortData + (i < shortCount ? 0 : 1)));
    blocks.push({ data: part, ecc: reedSolomon(part, eccLen) });
  }
  const bytes: number[] = [];
  for (let i = 0; i <= shortData; i++) for (const b of blocks) if (i < b.data.length) bytes.push(b.data[i]!);
  for (let i = 0; i < eccLen; i++) for (const b of blocks) bytes.push(b.ecc[i]!);
  return { version, bytes };
}

/** Nilai keburukan pola (makin kecil makin mudah dipindai). */
function penalty(m: boolean[][]): number {
  const size = m.length;
  const lines = [
    ...m.map((row) => row.map(Number).join("")),
    ...m.map((_, x) => m.map((row) => Number(row[x])).join("")),
  ];
  let score = 0;
  for (const line of lines) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
    score += 40 * (line.match(/(?=10111010000|00001011101)/g)?.length ?? 0);
  }
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = m[y]![x];
      if (c) dark++;
      if (x + 1 < size && y + 1 < size && c === m[y]![x + 1] && c === m[y + 1]![x] && c === m[y + 1]![x + 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
}

/** Matriks modul (true = gelap), tanpa zona tenang. */
export function qrMatrix(text: string): boolean[][] {
  const { version, bytes } = codewords(text);
  const size = version * 4 + 17;
  const grid = () => Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const modules = grid();
  const fixed = grid();
  const set = (x: number, y: number, dark: boolean) => {
    modules[y]![x] = dark;
    fixed[y]![x] = true;
  };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
      }
    }
  }
  if (version > 1) {
    const count = Math.floor(version / 7) + 2;
    const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
    const pos = [6];
    for (let p = size - 7; pos.length < count; p -= step) pos.splice(1, 0, p);
    const last = count - 1;
    pos.forEach((x, i) =>
      pos.forEach((y, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }),
    );
  }

  const drawFormat = (mask: number) => {
    const data = (1 << 3) | mask; // 01 = koreksi L
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0); // pesan tempat sebelum data diisi
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }

  // Isi data zig-zag per dua kolom dari kanan bawah.
  let n = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
        if (!fixed[y]![x] && n < bytes.length * 8) {
          modules[y]![x] = ((bytes[n >>> 3]! >>> (7 - (n & 7))) & 1) === 1;
          n++;
        }
      }
    }
  }

  const applyMask = (mask: number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y]![x] && MASKS[mask]!(x, y)) modules[y]![x] = !modules[y]![x];
  };
  let best = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask);
    drawFormat(mask);
    const score = penalty(modules);
    if (score < bestScore) [best, bestScore] = [mask, score];
    applyMask(mask); // XOR kedua kali = batal
  }
  applyMask(best);
  drawFormat(best);
  return modules;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body) >>> 0, body.length + 4);
  return out;
}

/** PNG hitam-putih (dengan zona tenang 4 modul) sebagai data URL. */
export function qrPngDataUrl(text: string, scale = 6): string {
  const matrix = qrMatrix(text);
  const width = (matrix.length + 8) * scale;
  const pixels = Buffer.alloc((width + 1) * width, 255);
  for (let y = 0; y < width; y++) {
    pixels[y * (width + 1)] = 0; // filter "none" di awal tiap baris
    const row = matrix[Math.floor(y / scale) - 4];
    if (!row) continue;
    for (let x = 0; x < width; x++) if (row[Math.floor(x / scale) - 4]) pixels[y * (width + 1) + 1 + x] = 0;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(width, 4);
  header[8] = 8; // 8 bit, abu-abu
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}
