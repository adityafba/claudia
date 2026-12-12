import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { galaxyFixture } from "./fixtures.test-util";
import { backoffDelay, connectEvents, HEARTBEAT_TIMEOUT_MS, type EventSourceLike } from "./sse";
import { createGalaxyStore } from "./store";

class FakeEventSource implements EventSourceLike {
  static all: FakeEventSource[] = [];
  onopen: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  closed = false;
  private listeners = new Map<string, ((ev: MessageEvent) => void)[]>();

  constructor(public url: string) {
    FakeEventSource.all.push(this);
  }
  static get last(): FakeEventSource {
    return FakeEventSource.all.at(-1)!;
  }
  addEventListener(type: string, fn: (ev: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.(new Event("open"));
  }
  fail() {
    this.onerror?.(new Event("error"));
  }
  emit(type: string, data: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: JSON.stringify(data) } as MessageEvent);
  }
}

function setup() {
  const fetchGalaxy = vi.fn(async () => galaxyFixture());
  const store = createGalaxyStore({ fetchGalaxy, storage: null, prefersReducedMotion: () => false });
  const stop = connectEvents(store, { createEventSource: (url) => new FakeEventSource(url) });
  return { store, stop, fetchGalaxy };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.all = [];
});
afterEach(() => vi.useRealTimers());

describe("backoffDelay", () => {
  it("1, 2, 4, 8, 16, 30, 30 detik", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map(backoffDelay)).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000,
    ]);
  });
});

describe("connectEvents", () => {
  it("membuka /api/d/events, memuat galaksi, lalu tersambung", async () => {
    const { store, fetchGalaxy, stop } = setup();
    expect(FakeEventSource.last.url).toBe("/api/d/events");
    expect(store.getState().connection).toBe("menyambung");
    FakeEventSource.last.open();
    expect(store.getState().connection).toBe("tersambung");
    await vi.runOnlyPendingTimersAsync();
    expect(fetchGalaxy).toHaveBeenCalled();
    expect(store.getState().galaxy).not.toBeNull();
    stop();
  });

  it("reconnect dengan jeda 1, 2, 4, 8, 16, 30, 30 detik; reset setelah berhasil", () => {
    const { store, stop } = setup();
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      const before = FakeEventSource.all.length;
      FakeEventSource.last.fail();
      expect(FakeEventSource.all[before - 1]!.closed).toBe(true);
      expect(store.getState().connection).toBe("terputus");
      let waited = 0;
      while (FakeEventSource.all.length === before) {
        vi.advanceTimersByTime(1_000);
        waited += 1_000;
        if (waited > 60_000) throw new Error("tidak pernah reconnect");
      }
      waits.push(waited / 1000);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 30, 30]);

    FakeEventSource.last.open();
    expect(store.getState().connection).toBe("tersambung");
    FakeEventSource.last.fail();
    const before = FakeEventSource.all.length;
    vi.advanceTimersByTime(999);
    expect(FakeEventSource.all.length).toBe(before);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.all.length).toBe(before + 1);
    stop();
  });

  it("tanpa heartbeat 45 detik → terputus, lalu pulih saat sambungan berikutnya terbuka", async () => {
    const { store, fetchGalaxy, stop } = setup();
    const first = FakeEventSource.last;
    first.open();
    await vi.advanceTimersByTimeAsync(0);
    const loadsAfterFirstOpen = fetchGalaxy.mock.calls.length;

    // Heartbeat menjaga sambungan tetap hidup.
    vi.advanceTimersByTime(30_000);
    first.emit("heartbeat", { now: "x" });
    vi.advanceTimersByTime(HEARTBEAT_TIMEOUT_MS - 1);
    expect(store.getState().connection).toBe("tersambung");

    // Sunyi 45 detik sejak heartbeat terakhir.
    vi.advanceTimersByTime(1);
    expect(store.getState().connection).toBe("terputus");
    expect(first.closed).toBe(true);

    vi.advanceTimersByTime(1_000);
    const second = FakeEventSource.last;
    expect(second).not.toBe(first);
    second.open();
    expect(store.getState().connection).toBe("tersambung");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchGalaxy.mock.calls.length).toBe(loadsAfterFirstOpen + 1); // galaksi dimuat ulang
    stop();
  });

  it("event diteruskan ke store; event dari sambungan lama diabaikan; data rusak diabaikan", async () => {
    const { store, stop } = setup();
    const es = FakeEventSource.last;
    es.open();
    await vi.advanceTimersByTimeAsync(0);
    es.emit("approval.decided", { id: 7, status: "approved" });
    expect(store.getState().galaxy!.pendingApprovals).toEqual([]);
    for (const fn of (es as unknown as { listeners: Map<string, ((ev: MessageEvent) => void)[]> }).listeners.get("worker.paused")!) {
      fn({ data: "{rusak" } as MessageEvent);
    }
    expect(store.getState().galaxy!.paused).toBeNull();

    es.fail();
    es.emit("worker.paused", { reason: "lama" });
    expect(store.getState().galaxy!.paused).toBeNull();
    stop();
  });

  it("stop menutup sambungan dan membatalkan semua timer", () => {
    const { stop } = setup();
    FakeEventSource.last.fail();
    stop();
    const n = FakeEventSource.all.length;
    vi.advanceTimersByTime(120_000);
    expect(FakeEventSource.all.length).toBe(n);
    expect(vi.getTimerCount()).toBe(0);
  });
});
