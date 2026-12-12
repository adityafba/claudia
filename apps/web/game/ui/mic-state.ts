export type MicState = "idle" | "requesting" | "listening" | "transcribing" | "denied" | "error";
export type MicEvent = "start" | "ready" | "stop" | "done" | "denied" | "fail" | "reset";
export function micTransition(state: MicState, event: MicEvent): MicState {
  if (event === "reset") return "idle";
  if (event === "fail" && ["requesting", "listening", "transcribing"].includes(state)) return "error";
  if (event === "denied" && state === "requesting") return "denied";
  if (event === "start" && ["idle", "denied", "error"].includes(state)) return "requesting";
  if (event === "ready" && state === "requesting") return "listening";
  if (event === "stop" && state === "listening") return "transcribing";
  if (event === "done" && state === "transcribing") return "idle";
  return state;
}
export function micBusy(state: MicState): boolean { return ["requesting", "listening", "transcribing"].includes(state); }
export function recorderMime(supported: (mime: string) => boolean): string | undefined {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(supported);
}
export function appendTranscript(draft: string, text: string, maxLength = 20_000): string {
  return `${draft}${draft && !/\s$/.test(draft) ? " " : ""}${text}`.slice(0, maxLength);
}
