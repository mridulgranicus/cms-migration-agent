import * as v from "valibot";

/**
 * Append-only migration decision audit trail.
 *
 * Enables revisiting why content type / blocks / taxonomy were chosen and
 * recreating a draft later from a sealed IR + decision journal (without
 * re-scraping when `reuse_ir` mode is used).
 */

export const DecisionKindSchema = v.picklist([
  "trail_opened",
  "content_type_selected",
  "content_type_unknown_resolved",
  "page_kind_selected",
  "layout_strategy_selected",
  "taxonomy_classified",
  "blocks_mapped",
  "media_mapped",
  "specialist_result",
  "ir_validated",
  "draft_upserted",
  "redirect_created",
  "approval_resolved",
  "recreate_prepared",
  "batch_item_claimed",
  "batch_item_completed",
  "note",
]);

export type DecisionKind = v.InferOutput<typeof DecisionKindSchema>;

export const DecisionEntrySchema = v.object({
  decisionId: v.pipe(v.string(), v.minLength(1)),
  trailId: v.pipe(v.string(), v.minLength(1)),
  kind: DecisionKindSchema,
  recordedAt: v.pipe(v.string(), v.minLength(1)),
  summary: v.pipe(v.string(), v.minLength(1)),
  rationale: v.optional(v.string()),
  skillName: v.optional(v.string()),
  toolName: v.optional(v.string()),
  modelId: v.optional(v.string()),
  /** Structured decision payload (selector JSON, block plan, taxonomy, etc.). */
  payload: v.optional(v.record(v.string(), v.unknown())),
});

export type DecisionEntry = v.InferOutput<typeof DecisionEntrySchema>;

export const DecisionTrailStatusSchema = v.picklist([
  "open",
  "sealed",
  "recreated",
]);

export type DecisionTrailStatus = v.InferOutput<typeof DecisionTrailStatusSchema>;

export const DecisionTrailSchema = v.object({
  trailId: v.pipe(v.string(), v.minLength(1)),
  projectId: v.pipe(v.string(), v.minLength(1)),
  conversationId: v.optional(v.string()),
  sourceUrl: v.pipe(v.string(), v.minLength(1)),
  targetCmsType: v.optional(v.string()),
  status: DecisionTrailStatusSchema,
  createdAt: v.pipe(v.string(), v.minLength(1)),
  updatedAt: v.pipe(v.string(), v.minLength(1)),
  decisions: v.array(DecisionEntrySchema),
  /** Final CanonicalDocument snapshot when sealed (for reuse_ir recreate). */
  sealedDocument: v.optional(v.record(v.string(), v.unknown())),
  sealedDocumentId: v.optional(v.string()),
  targetEntityId: v.optional(v.string()),
  /** If this trail was opened as a recreate of a prior trail. */
  recreateOfTrailId: v.optional(v.string()),
});

export type DecisionTrail = v.InferOutput<typeof DecisionTrailSchema>;

export const RecreateModeSchema = v.picklist(["reuse_ir", "redecide"]);
export type RecreateMode = v.InferOutput<typeof RecreateModeSchema>;

export function parseDecisionTrail(input: unknown): DecisionTrail {
  return v.parse(DecisionTrailSchema, input);
}

export function parseDecisionEntry(input: unknown): DecisionEntry {
  return v.parse(DecisionEntrySchema, input);
}
