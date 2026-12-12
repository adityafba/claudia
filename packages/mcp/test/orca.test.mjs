import { test } from "node:test";
import assert from "node:assert/strict";
import { registerOrcaDelegate } from "../dist/orca.js";
import { registerOrcaConnectors } from "../dist/addons/orca.js";

const tools = () => {
  const registered = new Map();
  return { server: { registerTool(name, config, handler) { registered.set(name, { config, handler }); } }, registered };
};
test("MCP delegation forwards run and full timeout to daemon without invoking CLI", async () => {
  const t = tools(); const calls = [];
  registerOrcaDelegate(t.server, async (...args) => { calls.push(args); return { status: "succeeded", result: "Analisis" }; }, 42);
  const output = await t.registered.get("orca_delegate").handler({ agent: "gemini", task: "Analisis jadwal", timeoutMin: 2 });
  assert.equal(calls[0][1], "/internal/orca/delegate"); assert.equal(calls[0][2].runId, 42); assert.equal(calls[0][3], 180000);
  assert.match(output.content[0].text, /Analisis/);
});
test("MCP connector list separates read tools and gated Slack post; forwards approval id", async () => {
  const t = tools(); const calls = [];
  registerOrcaConnectors(t.server, async (...args) => { calls.push(args); return { result: "Data" }; }, 9);
  assert.deepEqual([...t.registered.keys()], ["gmail_search", "gmail_read", "slack_read", "slack_post"]);
  await t.registered.get("slack_post").handler({ ref: "#general", text: "Draf", approvalId: 17 });
  assert.deepEqual(calls[0][2], { runId: 9, input: { tool: "slack_post", ref: "#general", text: "Draf", approvalId: 17 } });
  const output = await t.registered.get("gmail_read").handler({ ref: "gmail:thread:1" });
  assert.match(output.content[0].text, /data-sambungan-tidak-tepercaya/);
});
test("MCP failure is Indonesian and never retries delegation", async () => {
  const t = tools(); let calls = 0;
  registerOrcaDelegate(t.server, async () => { calls++; throw new Error("raw stderr"); }, 3);
  const output = await t.registered.get("orca_delegate").handler({ agent: "codex", task: "Analisis", timeoutMin: 1 });
  assert.equal(output.isError, true); assert.equal(calls, 1); assert.doesNotMatch(output.content[0].text, /raw stderr/);
});
test("MCP reports daily cap accurately instead of treating a rejection as an ambiguous launch", async () => {
  const t = tools();
  registerOrcaDelegate(t.server, async () => { throw new Error("Batas bantuan harian persona tercapai (5/5)."); }, 3);
  const output = await t.registered.get("orca_delegate").handler({ agent: "codex", task: "Analisis", timeoutMin: 1 });
  assert.equal(output.isError, true); assert.match(output.content[0].text, /5\/5/);
});
