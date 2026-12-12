import { registerPrereqRoutes } from "./routes/prereqs.js";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import YAML from "yaml";
import { z } from "zod";
import {
  tokenEquals, verifyPin, hashPin, updateConfig, newToken, nowIso, audit, kvGet,
  listPersonaIds, loadPersona, personaDir, PersonaSpecSchema, formatZodError, writePersona, mergeWithPack,
  gitHistory, restorePersona, enqueueDryRuns, getRolePack, listRolePacks,
  listRuns, getRun, runTitle, enqueueRun, countByStatus, usageSince, STATUS_LABEL,
  listApprovals, decideApproval, requestApproval, getApproval, markExecuting, markExecuted,
  startInterview, getInterview, listInterviews, interviewMessages, interviewTurn, updateSummary, generateFromInterview,
  interviewStateView, chooseRoles, addInterviewAttachment, addMissionFromForm,
  addKnowledge, listKnowledge, removeKnowledge, searchKnowledge, setKnowledgePrivate,
  listProfiles, getProfile, openLoginWindow, checkSession,
  addStationPage, removeStationPage, setMissionBrowse, stationPagesFor, stationReadingRows, STATION_READING, browseGrant,
  listAddonManifests, getAddonRow, configureAddon, testAddon, disableAddon, addonLoginCommand,
  runDoctor, summarize, backupArchive, MIN_PASSPHRASE, privacyStatus, acknowledgePrivacy, notifier, activeChannels, secrets, secretKeys, describeCron, resyncPersonas,
  PAUSE_KEY, logger, paths, stepsFromLog, jobRunPrompt, addMemory, searchMemories, runOutputs,
} from "@claudia/core";
import type { Ctx } from "./context.js";
import { registerSse, type SseOptions } from "./routes/sse.js";
import { registerGalaxyRoutes } from "./routes/galaxy.js";
import { registerAccountRoutes } from "./routes/accounts.js";
import { registerHookRoutes } from "./routes/hooks.js";
import { registerImportRoutes } from "./routes/import.js";
import { registerUpdateRoutes } from "./routes/update.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import { registerSpeechRoutes } from "./routes/speech.js";
import { registerOrcaRoutes } from "./routes/orca.js";
import { registerMemoryRoutes } from "./routes/memory.js";
import { registerChannelRoutes } from "./routes/channels.js";
import { registerInboxRoutes } from "./routes/inbox.js";
import { registerResultRoutes } from "./routes/results.js";

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const bad = (m: string) => new HttpError(400, m);
const notFound = (m: string) => new HttpError(404, m);

function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw bad(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

export function buildServer(ctx: Ctx, sseOptions?: SseOptions): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 60 * 1024 * 1024 });
  const { db } = ctx;

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const status = err instanceof HttpError ? err.status : err.statusCode && err.statusCode < 500 ? err.statusCode : 400;
    if (status >= 500) logger().error({ err: err.stack }, "API error");
    reply.status(status).send({ error: err.message });
  });

  // Autentikasi: semua rute kecuali /api/health wajib Bearer token lokal.
  app.addHook("onRequest", async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.routeOptions.url === "/api/health" || req.routeOptions.url?.startsWith("/hooks/")) return;
    const h = req.headers.authorization ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7) : undefined;
    if (!tokenEquals(token, ctx.config().apiToken)) {
      reply.status(401).send({ error: "Token tidak valid." });
    }
  });

  registerSse(app, ctx, sseOptions);
  registerAccountRoutes(app, ctx);
  registerPrereqRoutes(app, ctx);

  /* ---------------- kesehatan & ringkasan ---------------- */

  app.get("/api/health", async () => {
    let dbOk = true;
    try {
      db.prepare("SELECT 1").get();
    } catch {
      dbOk = false;
    }
    return {
      ok: dbOk,
      version: ctx.version,
      commit: ctx.commit ?? "",
      uptimeSec: Math.round((Date.now() - ctx.startedAt.getTime()) / 1000),
      db: dbOk,
      paused: !!kvGet(db, PAUSE_KEY),
      channels: activeChannels(),
    };
  });

  app.get("/api/overview", async () => {
    const cfg = ctx.config();
    const personas = listPersonaIds().map((id) => {
      try {
        const p = loadPersona(id);
        return { id, name: p.name, rolePack: p.role_pack, jobs: p.jobs.length, ok: true };
      } catch (e) {
        return { id, name: id, rolePack: "?", jobs: 0, ok: false, error: (e as Error).message };
      }
    });
    return {
      owner: cfg.owner.name,
      paused: kvGet(db, PAUSE_KEY) || null,
      quotaLimitedAt: kvGet(db, "quota.limited_at") || null,
      counts: countByStatus(db),
      usage24h: usageSince(db, new Date(Date.now() - 86_400_000)),
      pendingApprovals: listApprovals(db, "pending", 20),
      recentRuns: listRuns(db, { limit: 10 }).map((r) => ({ ...r, title: runTitle(db, r) })),
      upcoming: ctx.scheduler.upcoming(8),
      personas,
      channels: activeChannels(),
      active: ctx.worker.activeCount(),
    };
  });

  registerGalaxyRoutes(app, ctx);
  registerHookRoutes(app, ctx);
  registerImportRoutes(app, ctx);
  registerUpdateRoutes(app, ctx);
  registerSessionRoutes(app, ctx);
  registerSpeechRoutes(app, ctx);
  registerOrcaRoutes(app, ctx);
  registerMemoryRoutes(app, ctx);
  registerChannelRoutes(app, ctx);
  registerInboxRoutes(app, ctx);
  registerResultRoutes(app, ctx);

  /* ---------------- persona ---------------- */

  app.get("/api/personas", async () =>
    listPersonaIds().map((id) => {
      try {
        const p = loadPersona(id);
        return { id, name: p.name, rolePack: p.role_pack, summary: p.summary, jobs: p.jobs.length, agents: p.agents.length, ok: true };
      } catch (e) {
        return { id, name: id, ok: false, error: (e as Error).message };
      }
    }),
  );

  app.get<{ Params: { id: string } }>("/api/personas/:id", async (req) => {
    const id = req.params.id;
    if (!listPersonaIds().includes(id)) throw notFound("Persona tidak ditemukan.");
    const dir = personaDir(id);
    const read = (rel: string) => (fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel), "utf8") : null);
    let spec = null;
    let error = null;
    try {
      spec = loadPersona(id);
    } catch (e) {
      error = (e as Error).message;
    }
    return {
      id,
      spec,
      error,
      files: { "persona.yaml": read("persona.yaml"), "CLAUDE.md": read("CLAUDE.md"), "rules/aturan.md": read("rules/aturan.md") },
      history: gitHistory(dir),
      knowledge: listKnowledge(id),
    };
  });

  /** Simpan persona.yaml hasil edit pemilik: validasi penuh dulu, baru tulis ulang semua file turunan. */
  app.put<{ Params: { id: string } }>("/api/personas/:id/yaml", async (req) => {
    const { yaml } = parse(z.object({ yaml: z.string().min(10) }), req.body);
    let raw: unknown;
    try {
      raw = YAML.parse(yaml);
    } catch (e) {
      throw bad(`YAML tidak valid: ${(e as Error).message}`);
    }
    const parsed = PersonaSpecSchema.safeParse(raw);
    if (!parsed.success) throw bad(`persona.yaml tidak valid:\n${formatZodError(parsed.error)}`);
    if (parsed.data.id !== req.params.id) throw bad("id di YAML harus sama dengan persona yang diedit.");
    // Tanpa role pack: YAML pemilik adalah sumber kebenaran penuh; hanya validasi referensi.
    const spec = mergeWithPack(parsed.data, undefined);
    const r = writePersona(db, spec, { message: "Diedit lewat web UI" });
    return { ok: true, committed: r.committed };
  });

  app.post<{ Params: { id: string } }>("/api/personas/:id/regenerate", async (req) => {
    const spec = loadPersona(req.params.id);
    const r = writePersona(db, spec, { message: "Bangun ulang file persona" });
    return { ok: true, files: r.files.length };
  });

  app.post<{ Params: { id: string } }>("/api/personas/:id/restore", async (req) => {
    const { hash } = parse(z.object({ hash: z.string() }), req.body);
    restorePersona(db, req.params.id, hash);
    const spec = loadPersona(req.params.id);
    writePersona(db, spec, { message: `Sinkron setelah kembali ke ${hash}` });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/personas/:id/dry-run", async (req) => {
    return { runIds: enqueueDryRuns(db, loadPersona(req.params.id)) };
  });

  app.get<{ Params: { id: string } }>("/api/personas/:id/export", async (req, reply) => {
    const id = req.params.id;
    if (!listPersonaIds().includes(id)) throw notFound("Persona tidak ditemukan.");
    const out = path.join(paths().backups, `persona-${id}-${Date.now()}.tar.gz`);
    const r = spawnSync("tar", ["-czf", out, "--exclude", ".git", "-C", paths().personas, id]);
    if (r.status !== 0) throw new HttpError(500, "Ekspor gagal.");
    reply.header("content-type", "application/gzip").header("content-disposition", `attachment; filename="persona-${id}.tar.gz"`);
    const buf = fs.readFileSync(out);
    fs.rmSync(out, { force: true });
    return reply.send(buf);
  });

  /* ---------------- job ---------------- */

  app.get("/api/jobs", async () => {
    const rows = db.prepare("SELECT * FROM jobs ORDER BY persona_id, id").all() as Record<string, unknown>[];
    const specs = new Map<string, ReturnType<typeof loadPersona> | null>();
    return rows.map((r) => {
      const personaId = String(r.persona_id);
      if (!specs.has(personaId)) {
        try { specs.set(personaId, loadPersona(personaId)); } catch { specs.set(personaId, null); }
      }
      const spec = specs.get(personaId);
      return { ...r, persona_name: spec?.name ?? personaId, title: spec?.jobs.find((j) => j.id === r.id)?.title ?? String(r.id), schedule_label: r.cron ? describeCron(String(r.cron)) : "Manual" };
    });
  });

  app.post<{ Params: { persona: string; job: string } }>("/api/jobs/:persona/:job/run", async (req) => {
    const { dry } = parse(z.object({ dry: z.boolean().optional() }), req.body);
    const spec = loadPersona(req.params.persona);
    const job = spec.jobs.find((j) => j.id === req.params.job);
    if (!job) throw notFound("Job tidak ditemukan.");
    const run = enqueueRun(db, {
      personaId: spec.id,
      jobId: job.id,
      source: "manual",
      phase: dry ? "dry" : "normal",
      prompt: dry
        ? `[DRY-RUN] ${jobRunPrompt(job)}\n\nUji kering: rangkum apa yang AKAN dilakukan, tanpa aksi keluar.`
        : jobRunPrompt(job),
      priority: 70,
      maxRetries: dry ? 0 : ctx.config().runs.maxRetries,
    });
    audit(db, "owner", dry ? "job.dry_run" : "job.run", `${spec.id}/${job.id}`);
    return { runId: run.id };
  });

  // "Izinkan klik untuk membuka menu (tanpa mengisi form)" per misi (ADR-16).
  app.post<{ Params: { persona: string; job: string } }>("/api/jobs/:persona/:job/browse", async (req) => {
    const b = parse(z.object({ enabled: z.boolean(), station: z.string().max(64).optional() }), req.body);
    if (!listPersonaIds().includes(req.params.persona)) throw notFound("Persona tidak ditemukan.");
    try {
      const job = setMissionBrowse(db, req.params.persona, req.params.job, b.enabled, b.station);
      return { ok: true, browseClicks: !!job.browse_clicks, stations: job.requires_profiles };
    } catch (e) {
      throw bad((e as Error).message);
    }
  });

  app.post<{ Params: { persona: string; job: string } }>("/api/jobs/:persona/:job/toggle", async (req) => {
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    const spec = loadPersona(req.params.persona);
    const job = spec.jobs.find((j) => j.id === req.params.job);
    if (!job) throw notFound("Job tidak ditemukan.");
    job.enabled = enabled;
    writePersona(db, spec, { message: `${enabled ? "Aktifkan" : "Nonaktifkan"} job ${job.id}` });
    return { ok: true };
  });

  /* ---------------- run ---------------- */

  app.get<{ Querystring: { persona?: string; status?: string; since?: string; until?: string; limit?: string; offset?: string } }>("/api/runs", async (req) => {
    const q = req.query;
    const iso = (v: string | undefined, name: string) => {
      if (!v) return undefined;
      const t = Date.parse(v);
      if (!Number.isFinite(t)) throw new HttpError(400, `Parameter ${name} harus tanggal ISO.`);
      return new Date(t).toISOString();
    };
    return listRuns(db, {
      personaId: q.persona || undefined,
      status: q.status || undefined,
      since: iso(q.since, "since"),
      until: iso(q.until, "until"),
      limit: Math.min(Number(q.limit ?? 50) || 50, 200),
      offset: Number(q.offset ?? 0) || 0,
    }).map((r) => ({ ...r, title: runTitle(db, r), status_label: STATUS_LABEL[r.status] }));
  });

  app.get<{ Params: { id: string } }>("/api/runs/:id", async (req) => {
    const run = getRun(db, Number(req.params.id));
    if (!run) throw notFound("Run tidak ditemukan.");
    const steps =
      run.log_path && fs.existsSync(run.log_path)
        ? stepsFromLog(fs.readFileSync(run.log_path, "utf8").split("\n").slice(-2000).join("\n"))
        : [];
    const approvals = db.prepare("SELECT * FROM approvals WHERE run_id = ?").all(run.id);
    return {
      run: { ...run, title: runTitle(db, run), status_label: STATUS_LABEL[run.status] }, steps: steps.slice(-300), approvals,
      // C4: berkas hasil run ini (unduh lewat /api/personas/:id/results/:name)
      outputs: run.started_at || run.source === "file" ? runOutputs(db, run) : [],
    };
  });

  app.post("/api/runs", async (req) => {
    const { persona, prompt } = parse(z.object({ persona: z.string(), prompt: z.string().min(1).max(20_000) }), req.body);
    loadPersona(persona);
    const run = enqueueRun(db, { personaId: persona, source: "web", prompt, priority: 75, maxRetries: ctx.config().runs.maxRetries });
    return { runId: run.id };
  });

  app.post<{ Params: { id: string } }>("/api/runs/:id/cancel", async (req) => {
    const ok = ctx.worker.cancel(Number(req.params.id));
    if (!ok) throw bad("Run tidak bisa dibatalkan pada status ini.");
    audit(db, "owner", "run.cancel", req.params.id);
    return { ok };
  });

  /* ---------------- approval ---------------- */

  app.get<{ Querystring: { status?: string } }>("/api/approvals", async (req) => {
    const s = req.query.status as "pending" | undefined;
    return listApprovals(db, s || undefined, 200);
  });

  app.post<{ Params: { id: string } }>("/api/approvals/:id/decide", async (req) => {
    const b = parse(z.object({ decision: z.enum(["approved", "rejected"]), note: z.string().max(2000).optional(), by: z.string().optional(), expectedPreview: z.string().max(50000).nullable().optional() }), req.body);
    if (b.decision === "approved" && b.expectedPreview !== undefined && getApproval(db, Number(req.params.id))?.preview_json !== b.expectedPreview)
      throw new HttpError(409, "Draf sudah berubah. Muat ulang keputusan dan periksa balasan terbaru sebelum menyetujui.");
    const r = decideApproval(db, Number(req.params.id), b.decision, b.by ?? "web", b.note);
    return r;
  });

  /* ---------------- interview ---------------- */

  app.get("/api/rolepacks", async () =>
    listRolePacks().map((p) => ({ id: p.id, name: p.name, description: p.description, stages: p.stages, automationIdeas: p.automation_ideas, roles: p.roles, limitations: p.limitations })),
  );
  app.get("/api/interviews", async () => listInterviews(db));

  app.post("/api/interviews", async (req) => {
    const b = parse(
      z.object({
        personaId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "id persona: huruf kecil, angka, minus"),
        personaName: z.string().min(1).max(120).optional(),
        rolePack: z.string().max(40).optional(),
        update: z.boolean().optional(),
      }),
      req.body,
    );
    const exists = listPersonaIds().includes(b.personaId);
    if (b.update && !exists) throw notFound("Persona tidak ditemukan.");
    if (!b.update && exists) throw bad("Persona dengan id ini sudah ada. Pakai \"Ajari lagi\" di halaman persona.");
    if (!b.update && !b.personaName) throw bad("Nama peran belum diisi.");
    return startInterview(db, b);
  });

  const interviewDetail = (id: string) => {
    const iv = getInterview(db, id);
    if (!iv) throw notFound("Interview tidak ditemukan.");
    const state = interviewStateView(iv);
    return { interview: iv, summaries: JSON.parse(iv.summaries_json), messages: interviewMessages(db, iv.id), stages: state.stages, state };
  };
  app.get<{ Params: { id: string } }>("/api/interviews/:id", async (req) => interviewDetail(req.params.id));

  // Satu giliran wawancara. `?stream=1` mengalirkan teks Claudia (text/event-stream: delta, reset, done, error).
  const MessageBody = z.object({ text: z.string().max(20_000), skip: z.boolean().optional(), editLast: z.boolean().optional() });
  app.post<{ Params: { id: string }; Querystring: { stream?: string } }>("/api/interviews/:id/message", async (req, reply) => {
    const b = parse(MessageBody, req.body);
    const opts = { skip: b.skip, editLast: b.editLast };
    if (req.query.stream !== "1") return interviewTurn({ db, config: ctx.config() }, req.params.id, b.text, opts);
    if (!getInterview(db, req.params.id)) throw notFound("Interview tidak ditemukan.");
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    let open = true;
    reply.raw.on("close", () => {
      open = false;
    });
    const send = (event: string, data: unknown) => {
      if (open) reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    send("start", { at: new Date().toISOString() });
    // Giliran tetap diselesaikan dan disimpan walau browser terputus; pemilik bisa memuat ulang.
    try {
      const r = await interviewTurn({ db, config: ctx.config() }, req.params.id, b.text, { ...opts, onText: (e) => send(e.type, { text: e.text }) });
      send("done", r);
    } catch (e) {
      send("error", { error: (e as Error).message });
    } finally {
      if (open) reply.raw.end();
    }
    return reply;
  });

  app.post<{ Params: { id: string } }>("/api/interviews/:id/roles", async (req) => {
    const b = parse(z.object({ roles: z.array(z.record(z.unknown())).min(1).max(3) }), req.body);
    return chooseRoles(db, req.params.id, b.roles);
  });

  app.post<{ Params: { id: string } }>("/api/interviews/:id/attachments", async (req) => {
    const b = parse(z.object({ name: z.string().min(1).max(200), dataBase64: z.string().min(1).max(15_000_000) }), req.body);
    return addInterviewAttachment(db, req.params.id, b.name, Buffer.from(b.dataBase64, "base64"));
  });

  app.put<{ Params: { id: string } }>("/api/interviews/:id/summary", async (req) => {
    const b = parse(z.object({ stage: z.number().int(), text: z.string().max(20_000) }), req.body);
    updateSummary(db, req.params.id, b.stage, b.text);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/interviews/:id/generate", async (req) => {
    const b = parse(z.object({ enableJobs: z.array(z.string()).optional(), dryRun: z.boolean().optional(), singleMission: z.boolean().optional() }), req.body);
    const r = await generateFromInterview({ db, config: ctx.config() }, req.params.id, b);
    return {
      personaId: r.spec.id,
      jobs: r.spec.jobs.map((j) => ({ id: j.id, title: j.title, enabled: j.enabled, schedule: j.schedule ?? null })),
      dryRunIds: r.dryRunIds,
      quality: r.quality,
    };
  });

  // Formulir misi sederhana: apa, kapan, dari mana, perlu izin atau tidak.
  app.post<{ Params: { persona: string } }>("/api/personas/:persona/missions", async (req) => {
    const b = parse(
      z.object({
        what: z.string().min(5, "Tulis apa yang harus dikerjakan.").max(2000),
        when: z.string().max(80).optional(),
        source: z.string().min(3, "Tulis dari mana datanya.").max(500),
        needsApproval: z.boolean(),
        title: z.string().max(80).optional(),
      }),
      req.body,
    );
    if (!listPersonaIds().includes(req.params.persona)) throw notFound("Persona tidak ditemukan.");
    const job = addMissionFromForm(db, req.params.persona, b);
    return { id: job.id, title: job.title, enabled: job.enabled, schedule: job.schedule ?? null };
  });

  /* ---------------- knowledge ---------------- */

  app.get<{ Params: { persona: string } }>("/api/knowledge/:persona", async (req) => listKnowledge(req.params.persona as string));

  // Pencarian teks penuh untuk Arsip (persona + "Bersama").
  app.get<{ Params: { persona: string }; Querystring: { q?: string; limit?: string } }>("/api/knowledge/:persona/search", async (req) => {
    const q = (req.query.q ?? "").slice(0, 200);
    const limit = Math.min(Math.max(Number(req.query.limit ?? 20) || 20, 1), 50);
    return { results: q.trim() ? searchKnowledge(db, req.params.persona, q, limit) : [] };
  });

  app.post<{ Params: { persona: string } }>("/api/knowledge/:persona", async (req) => {
    const b = parse(z.object({ name: z.string().min(1), base64: z.string(), note: z.string().max(500).optional(), private: z.boolean().optional() }), req.body);
    return addKnowledge(db, req.params.persona, b.name, Buffer.from(b.base64, "base64"), b.note, { private: b.private });
  });

  // Tanda "jangan kirim ke AI": dokumen dipindah ke bagian yang tidak bisa dibaca maupun dicari agent.
  app.patch<{ Params: { persona: string; name: string } }>("/api/knowledge/:persona/:name", async (req) => {
    const b = parse(z.object({ private: z.boolean() }), req.body);
    return setKnowledgePrivate(db, req.params.persona, decodeURIComponent(req.params.name), b.private);
  });

  app.delete<{ Params: { persona: string; name: string } }>("/api/knowledge/:persona/:name", async (req) => {
    removeKnowledge(db, req.params.persona, decodeURIComponent(req.params.name));
    return { ok: true };
  });

  /* ---------------- profil browser ---------------- */

  app.get("/api/profiles", async () => listProfiles(db));

  // "Halaman yang sering dibuka" (ADR-16): pemilik menempel alamat; host di luar stasiun ditolak di core.
  const stationOwner = (id: string) => {
    const personaId = getProfile(db, id)?.persona_id;
    if (!personaId) throw notFound("Stasiun tidak ditemukan.");
    return personaId;
  };
  app.post<{ Params: { id: string } }>("/api/profiles/:id/pages", async (req) => {
    const b = parse(z.object({ url: z.string().trim().min(8, "Tempel alamat halamannya.").max(2000), name: z.string().trim().max(80).optional() }), req.body);
    try {
      return addStationPage(db, stationOwner(req.params.id), req.params.id, b);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw bad((e as Error).message);
    }
  });
  app.delete<{ Params: { id: string } }>("/api/profiles/:id/pages", async (req) => {
    const { url } = parse(z.object({ url: z.string().min(1).max(2000) }), req.body);
    try {
      removeStationPage(db, stationOwner(req.params.id), req.params.id, url);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw bad((e as Error).message);
    }
    return { ok: true };
  });
  app.get("/api/stations/reading", async () => ({ help: STATION_READING, stations: stationReadingRows() }));
  app.post<{ Params: { id: string } }>("/api/profiles/:id/login", async (req) => openLoginWindow(db, req.params.id));
  app.post<{ Params: { id: string } }>("/api/profiles/:id/check", async (req) => ({ status: await checkSession(db, req.params.id) }));

  /* ---------------- add-on ---------------- */

  app.get("/api/addons", async () =>
    listAddonManifests().map((m) => {
      const row = getAddonRow(db, m.id);
      return {
        id: m.id, name: m.name, version: m.version, description: m.description, category: m.category, cost_note: m.cost_note,
        permissions: m.permissions, builtin: m.builtin,
        fields: m.requires.map((f) => ({ ...f, command: undefined, hasCommand: !!f.command })),
        enabled: !!row?.enabled,
        personaIds: row ? (JSON.parse(row.persona_ids) as string[]) : [],
        settings: row ? JSON.parse(row.settings_json) : {},
        lastTestOk: row?.last_test_ok ?? null,
        lastTestAt: row?.last_test_at ?? null,
      };
    }),
  );

  app.post<{ Params: { id: string } }>("/api/addons/:id/configure", async (req) => {
    const b = parse(z.object({ values: z.record(z.string()), personaIds: z.array(z.string()) }), req.body);
    configureAddon(db, req.params.id, b.values, b.personaIds);
    // pastikan add-on tercantum di persona yang dipilih
    for (const pid of b.personaIds) {
      const spec = loadPersona(pid);
      if (!spec.addons.includes(req.params.id)) {
        spec.addons.push(req.params.id);
        writePersona(db, spec, { message: `Aktifkan add-on ${req.params.id}` });
      }
    }
    const test = testAddon(db, req.params.id);
    return { ok: true, test };
  });

  app.post<{ Params: { id: string } }>("/api/addons/:id/test", async (req) => testAddon(db, req.params.id));

  app.post<{ Params: { id: string } }>("/api/addons/:id/disable", async (req) => {
    const { purge } = parse(z.object({ purge: z.boolean().optional() }), req.body);
    const row = getAddonRow(db, req.params.id);
    disableAddon(db, req.params.id, !!purge);
    for (const pid of row ? (JSON.parse(row.persona_ids) as string[]) : []) {
      try {
        const spec = loadPersona(pid);
        spec.addons = spec.addons.filter((a) => a !== req.params.id);
        writePersona(db, spec, { message: `Nonaktifkan add-on ${req.params.id}` });
      } catch {
        /* persona mungkin sudah dihapus */
      }
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/addons/:id/login-command", async (req) => {
    const { values } = parse(z.object({ values: z.record(z.string()).default({}) }), req.body);
    const cmd = addonLoginCommand(req.params.id, values);
    return { command: cmd ? cmd.join(" ") : null };
  });

  /* ---------------- pengaturan ---------------- */

  app.get("/api/settings", async () => {
    const c = ctx.config();
    return {
      owner: c.owner,
      timezone: c.timezone,
      concurrency: c.concurrency,
      energyBudget24h: c.energyBudget24h,
      runs: c.runs,
      channels: c.channels,
      telegramTokenSet: !!secrets().get(secretKeys.telegramBotToken),
      pinSet: !!c.web.pinHash,
      secretStore: secrets().kind,
      personas: listPersonaIds(),
      accounts: { autoSwitch: c.accounts.autoSwitch },
      backup: { secondDir: c.backup.secondDir },
      daily: c.daily,
    };
  });

  app.put("/api/settings", async (req) => {
    const b = parse(
      z.object({
        ownerName: z.string().max(200).optional(),
        defaultPersona: z.string().optional(),
        timezone: z.string().optional(),
        concurrency: z.number().int().min(1).max(4).optional(),
        energyBudget24h: z
          .number({ invalid_type_error: "harus berupa angka" })
          .int("harus bilangan bulat")
          .min(1, "harus lebih dari 0")
          .optional(),
        defaultTimeoutSec: z.number().int().min(30).max(7200).optional(),
        approvalTtlHours: z.number().int().min(1).max(720).optional(),
        telegramAllowlist: z.array(z.string().regex(/^-?\d+$/)).optional(),
        telegramEnabled: z.boolean().optional(),
        whatsappAllowlist: z.array(z.string().regex(/^\d{8,15}$/)).optional(),
        whatsappEnabled: z.boolean().optional(),
        accounts: z.object({ autoSwitch: z.boolean() }).optional(),
        daily: z
          .object({
            reminderHours: z.number({ invalid_type_error: "harus berupa angka" }).int().min(0, "minimal 0").max(48, "maksimal 48 jam").optional(),
            morningBrief: z
              .object({
                enabled: z.boolean().optional(),
                time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "tulis jam seperti 07:00").optional(),
              })
              .optional(),
            photos: z.enum(["tanya", "arsip", "mati"]).optional(),
            webUrl: z
              .string()
              .trim()
              .max(300)
              .refine((v) => v === "" || /^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(v), "tulis alamat lengkap, mis. https://mac-mini.contoh.ts.net")
              .optional(),
          })
          .optional(),
        backupSecondDir: z
          .string()
          .trim()
          .max(500)
          .refine((v) => v === "" || (path.isAbsolute(v) && !/[\0\r\n]/.test(v)), "tulis alamat folder lengkap, mis. /Volumes/Cadangan/Claudia")
          .optional(),
      }),
      req.body,
    );
    if (b.timezone) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: b.timezone });
      } catch {
        throw bad("Zona waktu tidak dikenal.");
      }
    }
    updateConfig((c) => {
      if (b.ownerName !== undefined) c.owner.name = b.ownerName;
      if (b.defaultPersona !== undefined) c.owner.defaultPersona = b.defaultPersona || undefined;
      if (b.timezone) c.timezone = b.timezone;
      if (b.concurrency) c.concurrency = b.concurrency;
      if (b.energyBudget24h) c.energyBudget24h = b.energyBudget24h;
      if (b.defaultTimeoutSec) c.runs.defaultTimeoutSec = b.defaultTimeoutSec;
      if (b.approvalTtlHours) c.runs.approvalTtlHours = b.approvalTtlHours;
      if (b.telegramAllowlist) c.channels.telegram.allowlist = b.telegramAllowlist;
      if (b.telegramEnabled !== undefined) c.channels.telegram.enabled = b.telegramEnabled;
      if (b.whatsappAllowlist) c.channels.whatsapp.allowlist = b.whatsappAllowlist;
      if (b.whatsappEnabled !== undefined) c.channels.whatsapp.enabled = b.whatsappEnabled;
      if (b.accounts) c.accounts.autoSwitch = b.accounts.autoSwitch;
      if (b.backupSecondDir !== undefined) c.backup.secondDir = b.backupSecondDir;
      if (b.daily) {
        const d = b.daily;
        if (d.reminderHours !== undefined) c.daily.reminderHours = d.reminderHours;
        if (d.morningBrief?.enabled !== undefined) c.daily.morningBrief.enabled = d.morningBrief.enabled;
        if (d.morningBrief?.time !== undefined) c.daily.morningBrief.time = d.morningBrief.time;
        if (d.photos !== undefined) c.daily.photos = d.photos;
        if (d.webUrl !== undefined) c.daily.webUrl = d.webUrl.replace(/\/+$/, "");
      }
    });
    audit(db, "owner", "settings.update", undefined, Object.keys(b));
    const restartGateway = b.telegramEnabled !== undefined || b.whatsappEnabled !== undefined;
    if (restartGateway) void ctx.syncChannels?.();
    return { ok: true, restartGateway };
  });

  /* ---------------- privasi (ADR-15) ---------------- */

  app.get("/api/privacy", async () => privacyStatus(ctx.config()));

  app.post("/api/privacy/ack", async () => {
    const first = !ctx.config().privacy.acknowledgedAt;
    const acknowledgedAt = acknowledgePrivacy();
    if (first) audit(db, "owner", "privacy.acknowledged");
    return { acknowledgedAt };
  });

  app.post("/api/settings/telegram-token", async (req) => {
    const { token } = parse(z.object({ token: z.string().regex(/^\d+:[A-Za-z0-9_-]{30,}$/, "format token bot tidak valid") }), req.body);
    secrets().set(secretKeys.telegramBotToken, token);
    updateConfig((c) => {
      c.channels.telegram.enabled = true;
    });
    audit(db, "owner", "telegram.token_set");
    return { ok: true, restartGateway: true };
  });

  /* PIN web UI: disetel sekali saat setup; mengganti butuh PIN lama. */
  app.post("/api/auth/set-pin", async (req) => {
    const b = parse(z.object({ pin: z.string(), oldPin: z.string().optional() }), req.body);
    const c = ctx.config();
    if (c.web.pinHash && !(b.oldPin && verifyPin(b.oldPin, c.web.pinHash))) throw new HttpError(403, "PIN lama salah.");
    const h = hashPin(b.pin);
    updateConfig((cfg) => {
      cfg.web.pinHash = h;
      if (!cfg.web.sessionSecret) cfg.web.sessionSecret = newToken();
    });
    audit(db, "owner", "auth.pin_set");
    return { ok: true };
  });

  app.post("/api/auth/verify-pin", async (req) => {
    const { pin } = parse(z.object({ pin: z.string() }), req.body);
    const c = ctx.config();
    if (!c.web.pinHash) return { ok: false, needsSetup: true };
    const ok = verifyPin(pin, c.web.pinHash);
    audit(db, "web", ok ? "auth.login" : "auth.login_failed");
    return { ok, sessionSecret: ok ? c.web.sessionSecret : undefined };
  });

  /* ---------------- pemeliharaan ---------------- */

  app.get("/api/doctor", async () => {
    const checks = runDoctor({ config: ctx.config(), db }).map(({ autofix, ...c }) => ({ ...c, canFix: !!autofix }));
    return { checks, summary: summarize(checks as never) };
  });

  app.post("/api/doctor/fix", async () => {
    const results: { id: string; result: string }[] = [];
    for (const c of runDoctor({ config: ctx.config(), db, quick: true })) {
      if (c.autofix) {
        try {
          results.push({ id: c.id, result: c.autofix() });
        } catch (e) {
          results.push({ id: c.id, result: `gagal: ${(e as Error).message}` });
        }
      }
    }
    resyncPersonas(db);
    return { results };
  });

  app.post("/api/worker/resume", async () => {
    ctx.worker.resume();
    return { ok: true };
  });
  app.post("/api/worker/pause", async (req) => {
    const { reason } = parse(z.object({ reason: z.string().default("Dijeda oleh pemilik.") }), req.body);
    ctx.worker.pause(reason);
    audit(db, "owner", "worker.paused", undefined, reason);
    return { ok: true };
  });

  app.post("/api/backup", async (req) => {
    const b = parse(z.object({
      includeBrowserProfiles: z.boolean().optional(),
      // Sandi hanya dipakai untuk mengunci arsip ini; tidak disimpan dan tidak dicatat.
      sandi: z.string().min(MIN_PASSPHRASE, `Sandi cadangan minimal ${MIN_PASSPHRASE} karakter.`).max(256).optional(),
      keLokasiKedua: z.boolean().optional(),
    }), req.body);
    const secondDir = b.keLokasiKedua ? ctx.config().backup.secondDir || undefined : undefined;
    if (b.keLokasiKedua && !secondDir) throw new Error("Lokasi kedua belum diatur.");
    const r = backupArchive(db, { includeBrowserProfiles: b.includeBrowserProfiles, passphrase: b.sandi, secondDir });
    audit(db, "owner", "backup.created", path.basename(r.file), { encrypted: r.encrypted, copies: r.copies.length });
    return { file: r.file, encrypted: r.encrypted, copies: r.copies };
  });

  app.post("/api/resync", async () => resyncPersonas(db));

  /* ---------------- internal (dipanggil server MCP selama run) ---------------- */

  const runningRun = (runId: number) => {
    const r = getRun(db, runId);
    if (!r || r.status !== "running") throw new HttpError(409, "Run tidak sedang berjalan.");
    return r;
  };

  app.post("/internal/approvals", async (req) => {
    const b = parse(z.object({ runId: z.number().int(), action: z.string(), summary: z.string(), preview: z.string().optional() }), req.body);
    runningRun(b.runId);
    const a = await requestApproval(db, { ...b, ttlHours: ctx.config().runs.approvalTtlHours });
    return { id: a.id, expiresAt: a.expires_at };
  });

  app.get<{ Params: { id: string } }>("/internal/approvals/:id", async (req) => {
    const a = getApproval(db, Number(req.params.id));
    if (!a) throw notFound("Approval tidak ditemukan.");
    return { status: a.status, note: a.note };
  });

  /** Eksekusi hanya boleh dari run fase "approved" yang melanjutkan run pemilik approval tersebut. */
  const assertExecRight = (approvalId: number, runId: number) => {
    const run = runningRun(runId);
    const a = getApproval(db, approvalId);
    if (!a) throw notFound("Approval tidak ditemukan.");
    if (run.phase !== "approved" || run.parent_run_id !== a.run_id) {
      throw new HttpError(403, "Run ini tidak berhak mengeksekusi approval tersebut.");
    }
  };

  app.post<{ Params: { id: string } }>("/internal/approvals/:id/executing", async (req) => {
    const { runId } = parse(z.object({ runId: z.number().int() }), req.body);
    assertExecRight(Number(req.params.id), runId);
    markExecuting(db, Number(req.params.id));
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/internal/approvals/:id/executed", async (req) => {
    const { runId } = parse(z.object({ runId: z.number().int(), result: z.string().optional() }), req.body);
    assertExecRight(Number(req.params.id), runId);
    markExecuted(db, Number(req.params.id));
    return { ok: true };
  });

  // Peta halaman untuk agent (ADR-16): dibaca dari persona tepercaya, bukan dari berkas di disk.
  app.post("/internal/stations/pages", async (req) => {
    const { runId } = parse(z.object({ runId: z.number().int() }), req.body);
    const run = runningRun(runId);
    const granted = new Set(run.phase === "normal" ? browseGrant(run) : []);
    return { stations: stationPagesFor(loadPersona(run.persona_id)).map((s) => ({ ...s, clicks: granted.has(s.id) })) };
  });

  app.post("/internal/notify", async (req) => {
    const b = parse(z.object({ runId: z.number().int(), text: z.string().max(3500) }), req.body);
    const run = runningRun(b.runId);
    await notifier.owner(`🤖 [${run.persona_id}] ${b.text}`);
    audit(db, `run:${run.id}`, "notify", undefined, b.text.slice(0, 200));
    return { ok: true, at: nowIso() };
  });

  app.post("/internal/knowledge/search", async (req) => {
    const b = parse(z.object({ persona: z.string(), query: z.string(), limit: z.number().int().optional() }), req.body);
    return { results: searchKnowledge(db, b.persona, b.query, b.limit ?? 8) };
  });

  // Ingatan untuk agent: persona selalu diambil dari run yang sedang berjalan, bukan dari masukan agent.
  app.post("/internal/memory/search", async (req) => {
    const b = parse(z.object({ runId: z.number().int(), query: z.string().min(2).max(300), limit: z.number().int().min(1).max(30).optional() }), req.body);
    const run = runningRun(b.runId);
    return {
      results: searchMemories(db, run.persona_id, b.query, b.limit ?? 8).map((m) => ({
        id: m.id, scope: m.scope, kind: m.kind, text: m.text, pinned: m.pinned === 1, at: m.updated_at,
      })),
    };
  });

  app.post("/internal/memory/add", async (req) => {
    const b = parse(
      z.object({
        runId: z.number().int(),
        text: z.string().max(2000),
        kind: z.enum(["fakta", "preferensi", "keputusan"]).default("fakta"),
        scope: z.enum(["persona", "pemilik"]).default("persona"),
      }),
      req.body,
    );
    const run = runningRun(b.runId);
    if (run.phase === "dry") throw new HttpError(403, "Dry-run tidak boleh menulis ingatan.");
    // Ingatan pemilik berlaku untuk SEMUA persona: dari agent hanya menjadi usulan sampai pemilik menyetujuinya.
    const owner = b.scope === "pemilik";
    const m = addMemory(db, {
      scope: owner ? "owner" : "persona",
      personaId: owner ? null : run.persona_id,
      kind: b.kind,
      text: b.text,
      source: "agent",
      status: owner ? "usulan" : "aktif",
      jobId: run.job_id,
      runId: run.id,
      actor: `run:${run.id}`,
    });
    return { id: m.id, status: m.status };
  });

  return app;
}
