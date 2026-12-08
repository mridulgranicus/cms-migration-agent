import * as v from "valibot";

/**
 * Controlled taxonomy model for both traditional Drupal taxonomies and future
 * headless CMS / omnichannel search & navigation.
 */

export const TaxonomyTermSchema = v.object({
  /** Stable machine key (e.g. "parks-recreation"), never a CMS-specific integer ID. */
  id: v.pipe(v.string(), v.minLength(1)),
  label: v.pipe(v.string(), v.minLength(1)),
  parentId: v.optional(v.string()),
  synonyms: v.optional(v.array(v.string())),
  description: v.optional(v.string()),
  /** Target-CMS native ID once synced (e.g. Drupal taxonomy_term UUID). */
  externalId: v.optional(v.string()),
});

export const TaxonomyVocabularySchema = v.object({
  /** Stable machine name (e.g. "topic", "audience", "department", "content_category"). */
  id: v.pipe(v.string(), v.minLength(1)),
  label: v.pipe(v.string(), v.minLength(1)),
  required: v.optional(v.boolean()),
  multiSelect: v.optional(v.boolean()),
  allowNewTerms: v.optional(v.boolean()),
  terms: v.array(TaxonomyTermSchema),
});

export const TaxonomyRegistrySchema = v.object({
  version: v.literal(1),
  vocabularies: v.array(TaxonomyVocabularySchema),
});

export const TaxonomyAssignmentSchema = v.object({
  vocabularyId: v.pipe(v.string(), v.minLength(1)),
  termIds: v.array(v.pipe(v.string(), v.minLength(1))),
  /** 0..1 confidence from classifier; below threshold triggers human review. */
  confidence: v.pipe(v.number(), v.minValue(0), v.maxValue(1)),
  rationale: v.optional(v.string()),
  proposedNewTerms: v.optional(v.array(v.string())),
  reviewedBy: v.optional(v.string()),
});

export type TaxonomyTerm = v.InferOutput<typeof TaxonomyTermSchema>;
export type TaxonomyVocabulary = v.InferOutput<typeof TaxonomyVocabularySchema>;
export type TaxonomyRegistry = v.InferOutput<typeof TaxonomyRegistrySchema>;
export type TaxonomyAssignment = v.InferOutput<typeof TaxonomyAssignmentSchema>;

export type TaxonomyValidationResult = {
  ok: boolean;
  errors: string[];
  needsHumanReview: Array<{
    vocabularyId: string;
    reason: string;
    confidence: number;
    proposedNewTerms?: string[];
  }>;
};

/**
 * Validates taxonomy assignments against a controlled vocabulary registry.
 * Rejects unknown vocabularies/terms (unless proposed for review) and flags
 * low-confidence assignments so FLUE can pause for operator approval.
 */
export function validateTaxonomyAssignments(
  assignments: readonly TaxonomyAssignment[],
  registry: TaxonomyRegistry,
  minAutoApproveConfidence = 0.75,
): TaxonomyValidationResult {
  const errors: string[] = [];
  const needsHumanReview: TaxonomyValidationResult["needsHumanReview"] = [];

  const vocabById = new Map(registry.vocabularies.map((voc) => [voc.id, voc]));
  const assignedByVocab = new Map<string, TaxonomyAssignment>();

  for (const assignment of assignments) {
    const vocab = vocabById.get(assignment.vocabularyId);
    if (!vocab) {
      errors.push(`Unknown taxonomy vocabulary "${assignment.vocabularyId}".`);
      continue;
    }
    if (assignedByVocab.has(vocab.id)) {
      errors.push(`Duplicate taxonomy assignment for vocabulary "${vocab.id}".`);
      continue;
    }
    assignedByVocab.set(vocab.id, assignment);

    if (vocab.multiSelect === false && assignment.termIds.length > 1) {
      errors.push(`Vocabulary "${vocab.id}" allows only a single term, got ${assignment.termIds.length}.`);
    }

    const validTermIds = new Set(vocab.terms.map((t) => t.id));
    for (const termId of assignment.termIds) {
      if (!validTermIds.has(termId)) {
        errors.push(`Term "${termId}" does not exist in vocabulary "${vocab.id}".`);
      }
    }

    const hasProposals = (assignment.proposedNewTerms?.length ?? 0) > 0;
    if (hasProposals && !vocab.allowNewTerms) {
      errors.push(`Vocabulary "${vocab.id}" does not allow proposing new terms.`);
    } else if (hasProposals && !assignment.reviewedBy) {
      needsHumanReview.push({
        vocabularyId: vocab.id,
        reason: `Proposed new term(s): ${assignment.proposedNewTerms!.join(", ")}`,
        confidence: assignment.confidence,
        proposedNewTerms: assignment.proposedNewTerms,
      });
    }

    if (assignment.confidence < minAutoApproveConfidence && !assignment.reviewedBy) {
      needsHumanReview.push({
        vocabularyId: vocab.id,
        reason: `Confidence ${assignment.confidence.toFixed(2)} is below threshold ${minAutoApproveConfidence.toFixed(2)}.`,
        confidence: assignment.confidence,
      });
    }
  }

  for (const vocab of registry.vocabularies) {
    if (!vocab.required) continue;
    const assigned = assignedByVocab.get(vocab.id);
    if (!assigned || assigned.termIds.length === 0) {
      errors.push(`Required taxonomy vocabulary "${vocab.id}" has no assigned term.`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    needsHumanReview,
  };
}
