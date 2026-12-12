import { EventEmitter } from "node:events";
import { describe, it, vi, expect } from "vitest";
const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));
import { spawnSpeech } from "../src/speech.js";
describe("spawn suara tanpa shell", () => {
  it("menerapkan timeout, SIGKILL, shell false dan tidak mencatat keluaran", async () => {
    const child = new EventEmitter(); spawn.mockReturnValueOnce(child);
    const done = spawnSpeech("ffmpeg", ["-i", "/tmp/rekaman ; $(x).ogg"], { cwd: "/tmp", timeoutMs: 123, shell: false });
    expect(spawn).toHaveBeenCalledWith("ffmpeg", ["-i", "/tmp/rekaman ; $(x).ogg"], { cwd: "/tmp", shell: false, stdio: "ignore", timeout: 123, killSignal: "SIGKILL" });
    child.emit("close", 0); await done;
  });
  it("melaporkan kegagalan dan batas waktu tanpa data audio", async () => {
    const child = new EventEmitter(); spawn.mockReturnValueOnce(child);
    const done = spawnSpeech("whisper-cli", [], { cwd: "/tmp", timeoutMs: 1, shell: false });
    child.emit("close", null);
    await expect(done).rejects.toMatchObject({ statusCode: 422 });
  });
});
