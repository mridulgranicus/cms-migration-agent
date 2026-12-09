import * as v from "valibot";

/**
 * Bulk migration batch model — one parent run with many page items.
 * Each item is intended to become its own agent conversation / decision trail.
 */

export const BatchStatusSchema = v.picklist([
  "draft",
  "running",
  "paused",
  "completed",
  "failed",
  "cancelled",
]);

export type BatchStatus = v.InferOutput<typeof BatchStatusSchema>;

export const BatchItemStatusSchema = v.picklist([
  "pending",
  "queued",
  "running",
  "needs_review",
  "succeeded",
  "failed",
  "skipped",
]);

export type BatchItemStatus = v.InferOutput<typeof BatchItemStatusSchema>;

export const ContentTypeResolutionSchema = v.picklist([
  "known",
  "fallback_general",
  "proposed_unknown",
  "held_for_review",
]);

export type ContentTypeResolution = v.InferOutput<typeof ContentTypeResolutionSchema>;

export const BatchItemSchema = v.object({
  itemId: v.pipe(v.string(), v.minLength(1)),
  batchId: v.pipe(v.string(), v.minLength(1)),
  sourceUrl: v.pipe(v.string(), v.minLength(1)),
  sourceRecordId: v.optional(v.string()),
  titleHint: v.optional(v.string()),
  parentPath: v.optional(v.string()),
  status: BatchItemStatusSchema,
  conversationId: v.optional(v.string()),
  trailId: v.optional(v.string()),
  documentId: v.optional(v.string()),
  targetEntityId: v.optional(v.string()),
  /** Content type chosen or proposed for this page. */
  contentType: v.optional(v.string()),
  contentTypeResolution: v.optional(ContentTypeResolutionSchema),
  proposedContentType: v.optional(v.string()),
  pageKind: v.optional(v.string()),
  error: v.optional(v.string()),
  notes: v.optional(v.string()),
  createdAt: v.pipe(v.string(), v.minLength(1)),
  updatedAt: v.pipe(v.string(), v.minLength(1)),
});

export type BatchItem = v.InferOutput<typeof BatchItemSchema>;

export const BatchStatsSchema = v.object({
  total: v.number(),
  pending: v.number(),
  queued: v.number(),
  running: v.number(),
  needsReview: v.number(),
  succeeded: v.number(),
  failed: v.number(),
  skipped: v.number(),
});

export type BatchStats = v.InferOutput<typeof BatchStatsSchema>;

export const MigrationBatchSchema = v.object({
  batchId: v.pipe(v.string(), v.minLength(1)),
  projectId: v.pipe(v.string(), v.minLength(1)),
  name: v.pipe(v.string(), v.minLength(1)),
  status: BatchStatusSchema,
  defaultSourceAdapter: v.optional(v.string()),
  unknownContentTypePolicy: v.optional(
    v.picklist(["fallback_general", "propose_new", "hold_for_review"]),
  ),
  createdAt: v.pipe(v.string(), v.minLength(1)),
  updatedAt: v.pipe(v.string(), v.minLength(1)),
  items: v.array(BatchItemSchema),
  stats: BatchStatsSchema,
});

export type MigrationBatch = v.InferOutput<typeof MigrationBatchSchema>;

export function computeBatchStats(items: readonly BatchItem[]): BatchStats {
  const stats: BatchStats = {
    total: items.length,
    pending: 0,
    queued: 0,
    running: 0,
    needsReview: 0,
    succeeded: 0,
    failed: 0,
    skipped: 0,
  };
  for (const item of items) {
    switch (item.status) {
      case "pending":
        stats.pending++;
        break;
      case "queued":
        stats.queued++;
        break;
      case "running":
        stats.running++;
        break;
      case "needs_review":
        stats.needsReview++;
        break;
      case "succeeded":
        stats.succeeded++;
        break;
      case "failed":
        stats.failed++;
        break;
      case "skipped":
        stats.skipped++;
        break;
    }
  }
  return stats;
}

export function parseMigrationBatch(input: unknown): MigrationBatch {
  return v.parse(MigrationBatchSchema, input);
}
