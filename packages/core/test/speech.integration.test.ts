import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { transcribe, speechModelPath } from "../src/speech.js";
import { defaultConfig } from "../src/config.js";
import { paths } from "../src/paths.js";

it.skipIf(!process.env.WHISPER_TEST_MODEL)("menjalankan ffmpeg dan whisper sungguhan pada Mac", async () => {
  const config = defaultConfig(); config.speech = { engine: "whisper-local", model: "base" };
  fs.mkdirSync(path.dirname(speechModelPath("base")), { recursive: true });
  fs.symlinkSync(path.resolve(process.env.WHISPER_TEST_MODEL!), speechModelPath("base"));
  const input = path.join(paths().home, "sample.aiff");
  try {
    execFileSync("say", ["-v", "Damayanti", "Rekap tugas tiap Senin pagi", "-o", input]);
    const wav = path.join(paths().home, "sample.wav");
    execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-y", "-i", input, wav]);
    const result = await transcribe(fs.readFileSync(wav), "audio/wav", { lang: "id", config });
    expect(result.text.length).toBeGreaterThan(0); expect(result.durationSec).toBeGreaterThan(0);
    fs.rmSync(wav);
  } finally { fs.rmSync(input, { force: true }); fs.rmSync(speechModelPath("base"), { force: true }); }
}, 120_000);
