import { beforeEach, describe, it, expect, vi } from "vitest";
const auth = vi.hoisted(() => ({ isAuthed: vi.fn(), daemonConfig: vi.fn() }));
vi.mock("@/lib/server", () => auth);
import { POST } from "./route";
describe("proxy suara", () => {
  beforeEach(() => {
    auth.isAuthed.mockResolvedValue(true);
    auth.daemonConfig.mockReturnValue({ apiHost: "127.0.0.1", apiPort: 3738, apiToken: "secret-test-token" });
    vi.unstubAllGlobals();
  });
  it("memeriksa sesi sebelum membaca konfigurasi atau meneruskan audio", async () => {
    auth.isAuthed.mockResolvedValueOnce(false);
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    expect((await POST(new Request("http://127.0.0.1/api/d/transcribe", { method: "POST", body: "x" }))).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("meneruskan aliran biner dengan token hanya di sisi server", async () => {
    const fetch = vi.fn(async (_url: string, options: RequestInit) => {
      expect(options.headers).toEqual({ authorization: "Bearer secret-test-token", "content-type": "audio/webm;codecs=opus" });
      expect(await new Response(options.body).arrayBuffer()).toEqual(Uint8Array.from([0, 255, 127]).buffer);
      return Response.json({ text: "Rekap tugas" });
    });
    vi.stubGlobal("fetch", fetch);
    const response = await POST(new Request("http://127.0.0.1/api/d/transcribe", { method: "POST", headers: { "content-type": "audio/webm;codecs=opus" }, body: Uint8Array.from([0, 255, 127]) }));
    expect(await response.json()).toEqual({ text: "Rekap tugas" });
    expect(response.headers.has("authorization")).toBe(false);
  });
  it("menolak format dan ukuran sebelum mengirim ke daemon", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    expect((await POST(new Request("http://127.0.0.1/api/d/transcribe", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }))).status).toBe(415);
    expect((await POST(new Request("http://127.0.0.1/api/d/transcribe", { method: "POST", headers: { "content-type": "audio/wav", "content-length": String(25 * 1024 * 1024 + 1) }, body: "x" }))).status).toBe(413);
    expect(fetch).not.toHaveBeenCalled();
  });
});
