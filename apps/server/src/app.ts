import { dispatch } from "@flue/runtime";
import { createAgentRouter } from "@flue/runtime/routing";
import { Hono } from "hono";

import {
  UniversalMigrationAgent,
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
