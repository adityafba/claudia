import type { FastifyInstance } from "fastify";
import { buildGalaxy } from "@claudia/core";
import type { Ctx } from "../context.js";

/** GET /api/galaxy — satu panggilan untuk seluruh peta Rasi (lihat docs/02-api.md). */
export function registerGalaxyRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get("/api/galaxy", async () => buildGalaxy(ctx.db, ctx.config()));
}
