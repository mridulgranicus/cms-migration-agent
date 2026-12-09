import { defineTool, type ToolDefinition } from "@flue/runtime";
import * as v from "valibot";

import {
  BatchItemStatusSchema,
  BatchStatusSchema,
  ContentTypeResolutionSchema,
  UnknownContentTypePolicySchema,
  resolveUnknownContentType,
} from "@cms-migrator/core-ir";

import {
  getGlobalBatchStore,
  type BatchStore,
} from "../batch/store.js";
import { getProjectRuntime } from "../registry.js";

function toolOutput(output: Record<string, unknown>) {
  return { output: JSON.parse(JSON.stringify(output)) };
}

/**
 * Parse a simple URL list: newline/CSV (url, optional title, optional parentPath).
 */
export function parseBatchIntakeText(raw: string): Array<{
  sourceUrl: string;
  titleHint?: string;
  parentPath?: string;
  sourceRecordId?: string;
}> {
  const rows: Array<{
    sourceUrl: string;
    titleHint?: string;
    parentPath?: string;
    sourceRecordId?: string;
  }> = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.includes("\t")
      ? trimmed.split("\t")
      : trimmed.includes(",")
        ? trimmed.split(",").map((p) => p.trim())
        : [trimmed];
    const sourceUrl = (parts[0] ?? "").trim();
    if (!/^https?:\/\//i.test(sourceUrl)) continue;
    rows.push({
      sourceUrl,
      ...(parts[1] ? { titleHint: parts[1] } : {}),
      ...(parts[2] ? { parentPath: parts[2] } : {}),
      ...(parts[3] ? { sourceRecordId: parts[3] } : {}),
    });
  }
  return rows;
}

export function createBatchTools(options: {
  projectId: string | undefined;
  store?: BatchStore;
}): ToolDefinition[] {
  const store = options.store ?? getGlobalBatchStore();

  const requireProjectId = () => {
    if (!options.projectId) throw new Error("projectId is required for batch tools.");
    return options.projectId;
  };

  const createMigrationBatch = defineTool({
    name: "create_migration_batch",
    description:
      "Create a bulk migration batch for many source URLs. Use with add_batch_items / claim_next_batch_item.",
    input: v.object({
      name: v.pipe(v.string(), v.minLength(1)),
      defaultSourceAdapter: v.optional(v.string()),
      unknownContentTypePolicy: v.optional(UnknownContentTypePolicySchema),
    }),
    run: async ({ data }) => {
      const projectId = requireProjectId();
      const batch = await store.createBatch({
        projectId,
        name: data.name,
        ...(data.defaultSourceAdapter
          ? { defaultSourceAdapter: data.defaultSourceAdapter }
          : {}),
        ...(data.unknownContentTypePolicy
          ? { unknownContentTypePolicy: data.unknownContentTypePolicy }
          : {}),
      });
      return toolOutput({ ok: true, batchId: batch.batchId, batch });
    },
  });

  const addBatchItems = defineTool({
    name: "add_batch_items",
    description:
      "Add pages to a batch from an array and/or newline/CSV text (url[,title[,parentPath[,recordId]]]).",
    harness: true,
    input: v.object({
      batchId: v.pipe(v.string(), v.minLength(1)),
      items: v.optional(
        v.array(
          v.object({
            sourceUrl: v.pipe(v.string(), v.minLength(1)),
            titleHint: v.optional(v.string()),
            parentPath: v.optional(v.string()),
            sourceRecordId: v.optional(v.string()),
          }),
        ),
      ),
      intakeText: v.optional(v.string()),
      intakeFile: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const parsed: Array<{
        sourceUrl: string;
        titleHint?: string;
        parentPath?: string;
        sourceRecordId?: string;
      }> = [...(data.items ?? [])];
      if (data.intakeText) parsed.push(...parseBatchIntakeText(data.intakeText));
      if (data.intakeFile) {
        const raw = await harness.sandbox.readFile(data.intakeFile);
        parsed.push(...parseBatchIntakeText(raw));
      }
      const batch = await store.addItems({ batchId: data.batchId, items: parsed });
      await harness.sandbox.writeFile(
        "/workspace/batch/current.json",
        JSON.stringify(batch, null, 2),
      );
      return toolOutput({
        ok: true,
        batchId: batch.batchId,
        addedAttempted: parsed.length,
        stats: batch.stats,
        file: "/workspace/batch/current.json",
      });
    },
  });

  const listMigrationBatches = defineTool({
    name: "list_migration_batches",
    description: "List recent migration batches for this project.",
    input: v.object({
      limit: v.optional(v.pipe(v.number(), v.minValue(1), v.maxValue(200))),
    }),
    run: async ({ data }) => {
      const projectId = requireProjectId();
      const batches = await store.listBatches(projectId, data.limit ?? 50);
      return toolOutput({
        ok: true,
        count: batches.length,
        batches: batches.map((b) => ({
          batchId: b.batchId,
          name: b.name,
          status: b.status,
          stats: b.stats,
          updatedAt: b.updatedAt,
          unknownContentTypePolicy: b.unknownContentTypePolicy ?? null,
        })),
      });
    },
  });

  const getMigrationBatch = defineTool({
    name: "get_migration_batch",
    description: "Load a batch with items and stats; writes `/workspace/batch/current.json`.",
    harness: true,
    input: v.object({
      batchId: v.pipe(v.string(), v.minLength(1)),
    }),
    run: async ({ data, harness }) => {
      const batch = await store.getBatch(data.batchId);
      if (!batch) return toolOutput({ ok: false, error: `Unknown batch "${data.batchId}".` });
      await harness.sandbox.writeFile(
        "/workspace/batch/current.json",
        JSON.stringify(batch, null, 2),
      );
      return toolOutput({ ok: true, batch, file: "/workspace/batch/current.json" });
    },
  });

  const startMigrationBatch = defineTool({
    name: "start_migration_batch",
    description: "Mark a draft/paused batch as running so workers can claim items.",
    input: v.object({
      batchId: v.pipe(v.string(), v.minLength(1)),
    }),
    run: async ({ data }) => {
      const batch = await store.setBatchStatus(data.batchId, "running");
      return toolOutput({ ok: true, batchId: batch.batchId, status: batch.status, stats: batch.stats });
    },
  });

  const claimNextBatchItem = defineTool({
    name: "claim_next_batch_item",
    description:
      "Claim the next pending/queued page in a batch (worker scaffold). Returns the item to migrate in this conversation.",
    harness: true,
    input: v.object({
      batchId: v.pipe(v.string(), v.minLength(1)),
    }),
    run: async ({ data, harness }) => {
      const item = await store.claimNextItem(data.batchId);
      if (!item) {
        const batch = await store.getBatch(data.batchId);
        return toolOutput({
          ok: true,
          empty: true,
          batchStatus: batch?.status ?? null,
          stats: batch?.stats ?? null,
          message: "No claimable items (batch idle/complete or paused).",
        });
      }
      await harness.sandbox.writeFile(
        "/workspace/batch/claimed-item.json",
        JSON.stringify(item, null, 2),
      );
      return toolOutput({
        ok: true,
        empty: false,
        item,
        file: "/workspace/batch/claimed-item.json",
        next: "begin_decision_trail for item.sourceUrl, migrate page, then update_batch_item.",
      });
    },
  });

  const updateBatchItem = defineTool({
    name: "update_batch_item",
    description: "Update status/results for a batch item after migrate, review, or failure.",
    harness: true,
    input: v.object({
      batchId: v.pipe(v.string(), v.minLength(1)),
      itemId: v.pipe(v.string(), v.minLength(1)),
      status: v.optional(BatchItemStatusSchema),
      conversationId: v.optional(v.string()),
      trailId: v.optional(v.string()),
      documentId: v.optional(v.string()),
      targetEntityId: v.optional(v.string()),
      contentType: v.optional(v.string()),
      contentTypeResolution: v.optional(ContentTypeResolutionSchema),
      proposedContentType: v.optional(v.string()),
      pageKind: v.optional(v.string()),
      error: v.optional(v.string()),
      notes: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const item = await store.updateItem({
        batchId: data.batchId,
        itemId: data.itemId,
        ...(data.status ? { status: data.status } : {}),
        ...(data.conversationId !== undefined
          ? { conversationId: data.conversationId }
          : {}),
        ...(data.trailId !== undefined ? { trailId: data.trailId } : {}),
        ...(data.documentId !== undefined ? { documentId: data.documentId } : {}),
        ...(data.targetEntityId !== undefined
          ? { targetEntityId: data.targetEntityId }
          : {}),
        ...(data.contentType !== undefined ? { contentType: data.contentType } : {}),
        ...(data.contentTypeResolution !== undefined
          ? { contentTypeResolution: data.contentTypeResolution }
          : {}),
        ...(data.proposedContentType !== undefined
          ? { proposedContentType: data.proposedContentType }
          : {}),
        ...(data.pageKind !== undefined ? { pageKind: data.pageKind } : {}),
        ...(data.error !== undefined ? { error: data.error } : {}),
        ...(data.notes !== undefined ? { notes: data.notes } : {}),
      });
      const batch = await store.getBatch(data.batchId);
      if (batch) {
        await harness.sandbox.writeFile(
          "/workspace/batch/current.json",
          JSON.stringify(batch, null, 2),
        );
      }
      return toolOutput({ ok: true, item, stats: batch?.stats ?? null });
    },
  });

  const setMigrationBatchStatus = defineTool({
    name: "set_migration_batch_status",
    description: "Pause, resume (running), complete, fail, or cancel a batch.",
    input: v.object({
      batchId: v.pipe(v.string(), v.minLength(1)),
      status: BatchStatusSchema,
    }),
    run: async ({ data }) => {
      const batch = await store.setBatchStatus(data.batchId, data.status);
      return toolOutput({ ok: true, batchId: batch.batchId, status: batch.status, stats: batch.stats });
    },
  });

  const resolveUnknownContentTypeTool = defineTool({
    name: "resolve_unknown_content_type",
    description:
      "Resolve unmatched/unknown CMS content types using policy: fallback_general | propose_new | hold_for_review. Writes `/workspace/ir/content-type-resolution.json`.",
    harness: true,
    input: v.object({
      policy: v.optional(UnknownContentTypePolicySchema),
      proposedTypeId: v.optional(v.string()),
      proposedLabel: v.optional(v.string()),
      rationale: v.optional(v.string()),
      title: v.optional(v.string()),
      sourceUrl: v.optional(v.string()),
      rawTags: v.optional(v.array(v.string())),
      contentTypes: v.optional(
        v.array(
          v.object({
            id: v.pipe(v.string(), v.minLength(1)),
            label: v.optional(v.string()),
            description: v.optional(v.string()),
          }),
        ),
      ),
    }),
    run: async ({ data, harness }) => {
      const rt = options.projectId ? getProjectRuntime(options.projectId) : undefined;
      let contentTypes = data.contentTypes ?? [];
      if (!contentTypes.length && rt) {
        const schema = await rt.targetAdapter.discoverSchema();
        contentTypes = schema.contentTypes.map((c) => ({
          id: c.id,
          ...(c.label ? { label: c.label } : {}),
        }));
      }
      const batchPolicy = undefined; // optional future: read from claimed batch
      const result = resolveUnknownContentType({
        contentTypes,
        policy: data.policy ?? batchPolicy ?? "fallback_general",
        ...(data.proposedTypeId ? { proposedTypeId: data.proposedTypeId } : {}),
        ...(data.proposedLabel ? { proposedLabel: data.proposedLabel } : {}),
        ...(data.rationale ? { rationale: data.rationale } : {}),
        pageSignals: {
          ...(data.title ? { title: data.title } : {}),
          ...(data.sourceUrl ? { sourceUrl: data.sourceUrl } : {}),
          ...(data.rawTags ? { rawTags: data.rawTags } : {}),
        },
      });
      await harness.sandbox.writeFile(
        "/workspace/ir/content-type-resolution.json",
        JSON.stringify(result, null, 2),
      );
      return toolOutput({
        ok: true,
        ...result,
        file: "/workspace/ir/content-type-resolution.json",
        next: result.requiresHumanReview
          ? "Mark batch item needs_review or request human approval before upsert."
          : "Use contentType on IR meta and continue authoring.",
      });
    },
  });

  return [
    createMigrationBatch,
    addBatchItems,
    listMigrationBatches,
    getMigrationBatch,
    startMigrationBatch,
    claimNextBatchItem,
    updateBatchItem,
    setMigrationBatchStatus,
    resolveUnknownContentTypeTool,
  ];
}
