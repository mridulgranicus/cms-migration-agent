import { dispatch } from "@flue/runtime";
import { createAgentRouter } from "@flue/runtime/routing";
import { Hono } from "hono";

import {
  UniversalMigrationAgent,
  getGlobalBatchStore,
  getGlobalDecisionAuditStore,
  parseBatchIntakeText,
  registerConfiguredModelProviders,
} from "@cms-migrator/flue-engine";

// Register optional OpenAI-compatible providers (local Ollama/vLLM, Cursor
// gateway, LiteLLM / distributed agent meshes) before any agent runs.
registerConfiguredModelProviders();

export const AGENT_MOUNT_PATH = "/api/agents/migration";

/**
 * Hono HTTP front door for the generic FLUE CMS migration agent.
 * Mounts FLUE's agent router alongside health checks and out-of-band human
 * approval endpoints (`/api/approvals/:conversationId`).
 */
export function createMigrationHonoApp(): Hono {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  /** List decision audit trails for a project (revisit prior migrations). */
  app.get("/api/projects/:projectId/decision-trails", async (c) => {
    const projectId = c.req.param("projectId");
    const sourceUrl = c.req.query("sourceUrl") || undefined;
    const limitRaw = c.req.query("limit");
    const limit = limitRaw ? Number(limitRaw) : 50;
    const store = getGlobalDecisionAuditStore();
    const trails = await store.listTrails({
      projectId,
      ...(sourceUrl ? { sourceUrl } : {}),
      limit: Number.isFinite(limit) ? limit : 50,
    });
    return c.json({
      ok: true,
      count: trails.length,
      trails: trails.map((t) => ({
        trailId: t.trailId,
        sourceUrl: t.sourceUrl,
        status: t.status,
        updatedAt: t.updatedAt,
        decisionCount: t.decisions.length,
        sealedDocumentId: t.sealedDocumentId,
        targetEntityId: t.targetEntityId,
        recreateOfTrailId: t.recreateOfTrailId,
      })),
    });
  });

  /** Fetch one decision trail (full journal + sealed IR when present). */
  app.get("/api/decision-trails/:trailId", async (c) => {
    const trailId = c.req.param("trailId");
    const trail = await getGlobalDecisionAuditStore().getTrail(trailId);
    if (!trail) return c.json({ ok: false, error: "not_found" }, 404);
    return c.json({ ok: true, trail });
  });

  /** List migration batches for a project. */
  app.get("/api/projects/:projectId/batches", async (c) => {
    const projectId = c.req.param("projectId");
    const batches = await getGlobalBatchStore().listBatches(projectId, 50);
    return c.json({
      ok: true,
      count: batches.length,
      batches: batches.map((b) => ({
        batchId: b.batchId,
        name: b.name,
        status: b.status,
        stats: b.stats,
        updatedAt: b.updatedAt,
        unknownContentTypePolicy: b.unknownContentTypePolicy,
      })),
    });
  });

  /** Create a batch (scaffold; workers claim items later). */
  app.post("/api/projects/:projectId/batches", async (c) => {
    const projectId = c.req.param("projectId");
    const body = (await c.req.json()) as {
      name?: string;
      defaultSourceAdapter?: string;
      unknownContentTypePolicy?: "fallback_general" | "propose_new" | "hold_for_review";
      intakeText?: string;
      items?: Array<{
        sourceUrl: string;
        titleHint?: string;
        parentPath?: string;
        sourceRecordId?: string;
      }>;
    };
    if (!body.name?.trim()) return c.json({ error: "name is required" }, 400);
    const store = getGlobalBatchStore();
    const batch = await store.createBatch({
      projectId,
      name: body.name.trim(),
      ...(body.defaultSourceAdapter
        ? { defaultSourceAdapter: body.defaultSourceAdapter }
        : {}),
      ...(body.unknownContentTypePolicy
        ? { unknownContentTypePolicy: body.unknownContentTypePolicy }
        : {}),
    });
    const items = [
      ...(body.items ?? []),
      ...(body.intakeText ? parseBatchIntakeText(body.intakeText) : []),
    ];
    const withItems = items.length
      ? await store.addItems({ batchId: batch.batchId, items })
      : batch;
    return c.json({ ok: true, batch: withItems }, 201);
  });

  app.get("/api/batches/:batchId", async (c) => {
    const batch = await getGlobalBatchStore().getBatch(c.req.param("batchId"));
    if (!batch) return c.json({ ok: false, error: "not_found" }, 404);
    return c.json({ ok: true, batch });
  });

  app.post("/api/batches/:batchId/claim", async (c) => {
    const item = await getGlobalBatchStore().claimNextItem(c.req.param("batchId"));
    if (!item) return c.json({ ok: true, empty: true });
    return c.json({ ok: true, empty: false, item });
  });

  // Out-of-band human approval route — dispatches a `human-approval` signal to FLUE.
  app.post("/api/approvals/:conversationId", async (c) => {
    const conversationId = c.req.param("conversationId");
    const body = (await c.req.json()) as {
      approvalId?: string;
      decision?: "approve" | "deny";
      approver?: string;
    };
    if (!body.approvalId || (body.decision !== "approve" && body.decision !== "deny")) {
      return c.json({ error: "approvalId and decision ('approve' | 'deny') are required." }, 400);
    }

    const receipt = await dispatch(UniversalMigrationAgent, {
      id: conversationId,
      message: {
        kind: "signal",
        type: "human-approval",
        body: JSON.stringify({ approvalId: body.approvalId, decision: body.decision }),
        attributes: {
          approvalId: body.approvalId,
          decision: body.decision,
          approver: body.approver ?? "operator",
        },
      },
    });
    return c.json({ ok: true, submissionId: receipt.submissionId }, 202);
  });

  app.route(AGENT_MOUNT_PATH, createAgentRouter(UniversalMigrationAgent));

  return app;
}

export default createMigrationHonoApp();
