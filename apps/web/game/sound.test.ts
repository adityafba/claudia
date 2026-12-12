import { describe, expect, it, vi } from "vitest";
import { createSoundScheduler, nextCue, notesFor } from "./sound";
import { createGalaxyStore } from "./store";
import { galaxyFixture } from "./fixtures.test-util";

function fakeAudioContext() {
  const param = () => ({setValueAtTime:vi.fn(),setTargetAtTime:vi.fn(),cancelScheduledValues:vi.fn(),linearRampToValueAtTime:vi.fn(),exponentialRampToValueAtTime:vi.fn()});
  const gains: ReturnType<typeof gain>[] = [];
  function gain() { return {gain:param(),connect:vi.fn(),disconnect:vi.fn()}; }
  const oscillators: ReturnType<typeof oscillator>[] = [];
  function oscillator() { return {frequency:param(),type:"sine",connect:vi.fn(),disconnect:vi.fn(),start:vi.fn(),stop:vi.fn(),onended:null as (()=>void)|null}; }
  const context = {
    currentTime:10, state:"running", destination:{},
    createGain:()=>{const node=gain();gains.push(node);return node;},
    createOscillator:()=>{const node=oscillator();oscillators.push(node);return node;},
  };
  return {context, gains, oscillators, scheduler:createSoundScheduler(context as unknown as AudioContext)};
}

describe("penjadwal suara", () => {
  it("hanya menyediakan satu not transmisi atau dua not keputusan yang naik", () => {
    expect(notesFor("transmission")).toHaveLength(1);
    const notes=notesFor("approval");
    expect(notes).toHaveLength(2);
    expect(notes[1]!.frequency).toBeGreaterThan(notes[0]!.frequency);
    expect(notes[1]!.offset).toBeGreaterThan(notes[0]!.offset);
  });

  it("menjadwalkan attack/release dan membersihkan node setelah not selesai", () => {
    const {scheduler,oscillators,gains}=fakeAudioContext();
    expect(scheduler.cue("approval")).toBe(true);
    expect(oscillators.map(o=>o.start.mock.calls[0]![0])).toEqual([10,10.2]);
    expect(oscillators.map(o=>o.stop.mock.calls[0]![0])).toEqual([10.24,10.54]);
    expect(gains[1]!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.1,10.02);
    for(const node of oscillators) node.onended?.();
    expect(gains[1]!.disconnect).toHaveBeenCalledOnce();
    expect(oscillators[0]!.disconnect).toHaveBeenCalledOnce();
  });

  it("menggabungkan ledakan transmisi tetapi mendahulukan keputusan", () => {
    const {scheduler,context,oscillators}=fakeAudioContext();
    expect(scheduler.cue("transmission")).toBe(true);
    expect(scheduler.cue("transmission")).toBe(false);
    expect(scheduler.cue("approval")).toBe(true);
    expect(scheduler.cue("approval")).toBe(false);
    context.currentTime+=1;
    expect(scheduler.cue("transmission")).toBe(true);
    expect(oscillators).toHaveLength(4);
  });

  it("dengung hanya satu dan jauh lebih kecil daripada not, berhenti saat meninggalkan peta", () => {
    const {scheduler,oscillators,gains}=fakeAudioContext();
    scheduler.map(true); scheduler.map(true);
    expect(oscillators).toHaveLength(1);
    expect(oscillators[0]!.frequency.setValueAtTime).toHaveBeenCalledWith(55,10);
    expect(gains[1]!.gain.setValueAtTime).toHaveBeenCalledWith(0.035,10);
    scheduler.map(false);
    expect(oscillators[0]!.stop).toHaveBeenCalledOnce();
    expect(gains[1]!.disconnect).toHaveBeenCalledOnce();
  });

  it("tab tersembunyi segera bisu dan membatalkan not tertunda tanpa memutarnya ulang", () => {
    const {scheduler,oscillators,gains}=fakeAudioContext();
    scheduler.cue("approval"); scheduler.mute(true);
    expect(gains[0]!.gain.setValueAtTime).toHaveBeenLastCalledWith(0,10);
    expect(scheduler.cue("approval")).toBe(false);
    expect(oscillators.every(o=>o.disconnect.mock.calls.length===1)).toBe(true);
    scheduler.mute(false);
    expect(oscillators).toHaveLength(2);
  });

  it("volume dinormalisasi, nol/suspended tidak berbunyi, dispose membersihkan semuanya", () => {
    const {scheduler,context,oscillators,gains}=fakeAudioContext();
    scheduler.volume(8);
    expect(gains[0]!.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.18,10,0.03);
    scheduler.volume(-1); expect(scheduler.cue("approval")).toBe(false);
    scheduler.volume(0.5); context.state="suspended"; expect(scheduler.cue("approval")).toBe(false);
    context.state="running"; scheduler.map(true); scheduler.cue("approval"); scheduler.dispose();
    expect(oscillators.every(o=>o.disconnect.mock.calls.length===1)).toBe(true);
    expect(gains.every(g=>g.disconnect.mock.calls.length===1)).toBe(true);
    expect(scheduler.cue("approval")).toBe(false);
  });
});

describe("pemilihan bunyi dari store", () => {
  const store = () => createGalaxyStore({storage:null, now:()=>1000});

  it("mati bawaan, termasuk jika mode kurangi gerakan berubah", () => {
    const s=store(); const before=s.getState();
    s.getState().transmit({text:"Misi selesai",kind:"ok"});
    s.getState().setPref("reducedMotion",true);
    expect(nextCue(before,s.getState())).toBeNull();
  });

  it("snapshot awal dan refresh yang sama diam; keputusan baru berbunyi satu kali", () => {
    const s=store(); s.getState().setPref("sound",true);
    let before=s.getState(); s.getState().setGalaxy(galaxyFixture());
    expect(nextCue(before,s.getState())).toBeNull();
    before=s.getState(); s.getState().setGalaxy(galaxyFixture());
    expect(nextCue(before,s.getState())).toBeNull();
    before=s.getState();
    s.getState().ingest({type:"approval.created",data:{id:999,personaId:"dosen",action:"Kirim",expiresAt:"2099-01-01"}});
    expect(nextCue(before,s.getState())).toBe("approval");
    before=s.getState(); s.getState().pinTransmission(s.getState().transmissions[0]!.id);
    expect(nextCue(before,s.getState())).toBeNull();
  });

  it("transmisi info/selesai berbunyi juga saat kurangi gerakan; kegagalan dan peringatan diam", () => {
    const s=store(); s.getState().setPref("sound",true); s.getState().setPref("reducedMotion",true);
    for(const kind of ["info","ok","bad","warn","decision"] as const) {
      const before=s.getState(); s.getState().transmit({text:kind,kind});
      expect(nextCue(before,s.getState())).toBe(kind==="info"||kind==="ok"?"transmission":null);
    }
  });
});
