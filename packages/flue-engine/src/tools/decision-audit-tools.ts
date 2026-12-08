import { defineTool, type ToolDefinition } from "@flue/runtime";
import * as v from "valibot";

import { DecisionKindSchema, type CanonicalDocument } from "@cms-migrator/core-ir";

import {
  getGlobalDecisionAuditStore,
  type DecisionAuditStore,
} from "../audit/decision-store.js";
import { getProjectRuntime } from "../registry.js";

async function writeTrailArtifact(
  harness: { sandbox: { writeFile: (path: string, content: string) => Promise<void> } },
  trail: unknown,
): Promise<void> {
  await harness.sandbox.writeFile("/workspace/audit/trail.json", JSON.stringify(trail, null, 2));
}

/** FLUE tool outputs must be JSON values (`unknown` payloads are not assignable). */
function asJson(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

function toolOutput(output: Record<string, unknown>) {
  // JSON.parse → any so FLUE ToolRunOutputValue accepts nested decision payloads.
  return { output: JSON.parse(JSON.stringify(output)) };
}

/**
 * Decision audit tools: open/record/list/get/seal trails and prepare recreate.
 */
export function createDecisionAuditTools(options: {
  projectId: string | undefined;
  conversationId?: string;
  store?: DecisionAuditStore;
}): ToolDefinition[] {
  const store = options.store ?? getGlobalDecisionAuditStore();

  const requireProjectId = () => {
    if (!options.projectId) throw new Error("projectId is required for decision audit tools.");
    return options.projectId;
  };

  const beginDecisionTrail = defineTool({
    name: "begin_decision_trail",
    description:
      "Open an append-only migration decision trail for a source URL (audit + later recreate). Writes `/workspace/audit/trail.json`.",
    harness: true,
    input: v.object({
      sourceUrl: v.pipe(v.string(), v.minLength(1)),
      recreateOfTrailId: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const projectId = requireProjectId();
      const rt = getProjectRuntime(projectId);
      const trail = await store.openTrail({
        projectId,
        sourceUrl: data.sourceUrl,
        ...(options.conversationId ? { conversationId: options.conversationId } : {}),
        ...(rt?.targetAdapter.cmsType ? { targetCmsType: rt.targetAdapter.cmsType } : {}),
        ...(data.recreateOfTrailId ? { recreateOfTrailId: data.recreateOfTrailId } : {}),
      });
      await writeTrailArtifact(harness, trail);
      return toolOutput({
        ok: true,
        trailId: trail.trailId,
        file: "/workspace/audit/trail.json",
        trail: asJson(trail),
      });
    },
  });

  const recordMigrationDecision = defineTool({
    name: "record_migration_decision",
    description:
      "Append a decision to the active trail (content type, page kind, taxonomy, blocks, specialist result, etc.).",
    harness: true,
    input: v.object({
      trailId: v.pipe(v.string(), v.minLength(1)),
      kind: DecisionKindSchema,
      summary: v.pipe(v.string(), v.minLength(1)),
      rationale: v.optional(v.string()),
      skillName: v.optional(v.string()),
      toolName: v.optional(v.string()),
      modelId: v.optional(v.string()),
      payload: v.optional(v.record(v.string(), v.unknown())),
    }),
    run: async ({ data, harness }) => {
      const entry = await store.recordDecision({
        trailId: data.trailId,
        kind: data.kind,
        summary: data.summary,
        ...(data.rationale ? { rationale: data.rationale } : {}),
        ...(data.skillName ? { skillName: data.skillName } : {}),
        ...(data.toolName ? { toolName: data.toolName } : {}),
        ...(data.modelId ? { modelId: data.modelId } : {}),
        ...(data.payload ? { payload: data.payload } : {}),
      });
      const trail = await store.getTrail(data.trailId);
      if (trail) await writeTrailArtifact(harness, trail);
      return toolOutput({
        ok: true,
        decisionId: entry.decisionId,
        entry: asJson(entry),
        file: "/workspace/audit/trail.json",
      });
    },
  });

  const getDecisionTrail = defineTool({
    name: "get_decision_trail",
    description: "Load a decision trail by id (full journal + sealed IR if present).",
    harness: true,
    input: v.object({
      trailId: v.pipe(v.string(), v.minLength(1)),
    }),
    run: async ({ data, harness }) => {
      const trail = await store.getTrail(data.trailId);
      if (!trail) return toolOutput({ ok: false, error: `Unknown trail "${data.trailId}".` });
      await writeTrailArtifact(harness, trail);
      return toolOutput({ ok: true, trail: asJson(trail), file: "/workspace/audit/trail.json" });
    },
  });

  const listDecisionTrails = defineTool({
    name: "list_decision_trails",
    description: "List decision trails for this project (optionally filtered by source URL).",
    input: v.object({
      sourceUrl: v.optional(v.string()),
      limit: v.optional(v.pipe(v.number(), v.minValue(1), v.maxValue(200))),
    }),
    run: async ({ data }) => {
      const projectId = requireProjectId();
      const trails = await store.listTrails({
        projectId,
        ...(data.sourceUrl ? { sourceUrl: data.sourceUrl } : {}),
        limit: data.limit ?? 50,
      });
      return toolOutput({
        ok: true,
        count: trails.length,
        trails: trails.map((t) => ({
          trailId: t.trailId,
          sourceUrl: t.sourceUrl,
          status: t.status,
          updatedAt: t.updatedAt,
          decisionCount: t.decisions.length,
          sealedDocumentId: t.sealedDocumentId ?? null,
          targetEntityId: t.targetEntityId ?? null,
          recreateOfTrailId: t.recreateOfTrailId ?? null,
        })),
      });
    },
  });

  const sealDecisionTrail = defineTool({
    name: "seal_decision_trail",
    description:
      "Seal a trail with the final Canonical IR snapshot so it can be reused later via prepare_recreate_from_trail.",
    harness: true,
    input: v.object({
      trailId: v.pipe(v.string(), v.minLength(1)),
      irFile: v.optional(v.string()),
      targetEntityId: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const path = data.irFile?.trim() || "/workspace/ir/document.json";
      let sealedDocument: Record<string, unknown> | undefined;
      let sealedDocumentId: string | undefined;
      try {
        const raw = await harness.sandbox.readFile(path);
        sealedDocument = JSON.parse(raw) as Record<string, unknown>;
        if (typeof sealedDocument.documentId === "string") {
          sealedDocumentId = sealedDocument.documentId;
        }
      } catch {
        // allow seal metadata-only
      }
      const trail = await store.sealTrail({
        trailId: data.trailId,
        status: "sealed",
        ...(sealedDocument ? { sealedDocument } : {}),
        ...(sealedDocumentId ? { sealedDocumentId } : {}),
        ...(data.targetEntityId ? { targetEntityId: data.targetEntityId } : {}),
      });
      await writeTrailArtifact(harness, trail);
      return toolOutput({
        ok: true,
        trailId: trail.trailId,
        status: trail.status,
        sealedDocumentId: sealedDocumentId ?? null,
        file: "/workspace/audit/trail.json",
      });
    },
  });

  const prepareRecreateFromTrail = defineTool({
    name: "prepare_recreate_from_trail",
    description:
      "Recreate workspace artifacts from a prior trail. mode=reuse_ir restores sealed IR for upsert without re-deciding; mode=redecide restores decision journal context and opens a new trail.",
    harness: true,
    input: v.object({
      trailId: v.pipe(v.string(), v.minLength(1)),
      mode: v.picklist(["reuse_ir", "redecide"]),
    }),
    run: async ({ data, harness }) => {
      const projectId = requireProjectId();
      const prior = await store.getTrail(data.trailId);
      if (!prior) return toolOutput({ ok: false, error: `Unknown trail "${data.trailId}".` });

      await harness.sandbox.writeFile(
        "/workspace/audit/prior-trail.json",
        JSON.stringify(prior, null, 2),
      );
      await harness.sandbox.writeFile(
        "/workspace/audit/decision-journal.md",
        formatJournalMarkdown(prior),
      );

      if (data.mode === "reuse_ir") {
        if (!prior.sealedDocument) {
          return toolOutput({
            ok: false,
            error: `Trail "${data.trailId}" has no sealedDocument; seal it first or use mode=redecide.`,
          });
        }
        const doc = prior.sealedDocument as unknown as CanonicalDocument;
        const withProv = {
          ...doc,
          provenance: {
            ...(typeof doc.provenance === "object" && doc.provenance ? doc.provenance : {}),
            decisionTrailId: prior.trailId,
            recreateMode: "reuse_ir",
            recreateFromTrailId: prior.trailId,
          },
        };
        await harness.sandbox.writeFile(
          "/workspace/ir/document.json",
          JSON.stringify(withProv, null, 2),
        );
        if (Array.isArray((withProv as { blocks?: unknown }).blocks)) {
          await harness.sandbox.writeFile(
            "/workspace/ir/blocks.json",
            JSON.stringify({ blocks: (withProv as { blocks: unknown }).blocks }, null, 2),
          );
        }
        return toolOutput({
          ok: true,
          mode: "reuse_ir",
          sourceTrailId: prior.trailId,
          irFile: "/workspace/ir/document.json",
          journalFile: "/workspace/audit/decision-journal.md",
          next: "Call upsert_target_draft to re-apply the sealed IR (unpublished draft).",
        });
      }

      // redecide: open a new trail linked to the prior one
      const rt = getProjectRuntime(projectId);
      const next = await store.openTrail({
        projectId,
        sourceUrl: prior.sourceUrl,
        ...(options.conversationId ? { conversationId: options.conversationId } : {}),
        ...(rt?.targetAdapter.cmsType ? { targetCmsType: rt.targetAdapter.cmsType } : {}),
        recreateOfTrailId: prior.trailId,
      });
      await store.recordDecision({
        trailId: next.trailId,
        kind: "recreate_prepared",
        summary: `Prepared redecide from trail ${prior.trailId}`,
        toolName: "prepare_recreate_from_trail",
        payload: {
          priorTrailId: prior.trailId,
          priorDecisionCount: prior.decisions.length,
          priorKinds: prior.decisions.map((d) => d.kind),
        },
      });
      const refreshed = await store.getTrail(next.trailId);
      if (refreshed) await writeTrailArtifact(harness, refreshed);

      return toolOutput({
        ok: true,
        mode: "redecide",
        sourceTrailId: prior.trailId,
        newTrailId: next.trailId,
        journalFile: "/workspace/audit/decision-journal.md",
        file: "/workspace/audit/trail.json",
        next: "Re-run selector/author/validator using the journal as context; record new decisions on newTrailId.",
      });
    },
  });

  return [
    beginDecisionTrail,
    recordMigrationDecision,
    getDecisionTrail,
    listDecisionTrails,
    sealDecisionTrail,
    prepareRecreateFromTrail,
  ];
}

function formatJournalMarkdown(trail: {
  trailId: string;
  sourceUrl: string;
  status: string;
  decisions: Array<{
    recordedAt: string;
    kind: string;
    summary: string;
    rationale?: string;
    skillName?: string;
    toolName?: string;
  }>;
}): string {
  const lines = [
    `# Decision journal`,
    ``,
    `- Trail: \`${trail.trailId}\``,
    `- Source: ${trail.sourceUrl}`,
    `- Status: ${trail.status}`,
    ``,
    `## Decisions`,
    ``,
  ];
  for (const d of trail.decisions) {
    lines.push(`### ${d.recordedAt} — ${d.kind}`);
    lines.push(d.summary);
    if (d.rationale) lines.push(``, `Rationale: ${d.rationale}`);
    if (d.skillName) lines.push(`Skill: \`${d.skillName}\``);
    if (d.toolName) lines.push(`Tool: \`${d.toolName}\``);
    lines.push(``);
  }
  return lines.join("\n");
}
