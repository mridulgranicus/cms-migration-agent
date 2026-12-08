import * as v from "valibot";

/**
 * CMS-agnostic controlled taxonomy model.
 *
 * The same YAML/JSON manifest and IR assignments work for Drupal Taxonomy,
 * headless JSON, Strapi, Directus, Contentful, Sanity, etc. Stable machine
 * `id`s live in the IR; CMS-native identifiers (Drupal term UUID, Strapi
 * entry id, Contentful sys.id, …) are stored only on `externalId` after sync.
 */

export const TaxonomyTermSchema = v.object({
  /** Stable machine key (e.g. "parks-recreation"), never a CMS-specific integer ID. */
  id: v.pipe(v.string(), v.minLength(1)),
  label: v.pipe(v.string(), v.minLength(1)),
  parentId: v.optional(v.string()),
  synonyms: v.optional(v.array(v.string())),
  description: v.optional(v.string()),
  /**
   * Target-CMS native ID once synced
   * (Drupal taxonomy_term UUID, Strapi id, Contentful sys.id, Sanity _id, …).
   */
  externalId: v.optional(v.string()),
});

export const TaxonomyVocabularySchema = v.object({
  /**
   * Stable machine name shared across CMS targets
   * (e.g. "topic", "audience", "department", "content_category").
   * For Drupal this is typically the vocabulary machine name.
   */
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

/** Empty controlled registry used when no inline/file taxonomy is configured yet. */
export const EMPTY_TAXONOMY_REGISTRY: TaxonomyRegistry = {
  version: 1,
  vocabularies: [],
};

export function cloneTaxonomyRegistry(registry: TaxonomyRegistry): TaxonomyRegistry {
  return {
    version: 1,
    vocabularies: registry.vocabularies.map((vocab) => ({
      ...vocab,
      terms: vocab.terms.map((term) => ({ ...term, synonyms: term.synonyms ? [...term.synonyms] : undefined })),
    })),
  };
}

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

function mergeStringLists(
  base: readonly string[] | undefined,
  overlay: readonly string[] | undefined,
): string[] | undefined {
  if (!base?.length && !overlay?.length) return undefined;
  return [...new Set([...(base ?? []), ...(overlay ?? [])])];
}

function mergeTerm(base: TaxonomyTerm, overlay: TaxonomyTerm): TaxonomyTerm {
  return {
    id: base.id,
    label: overlay.label || base.label,
    ...(overlay.parentId !== undefined
      ? { parentId: overlay.parentId }
      : base.parentId !== undefined
        ? { parentId: base.parentId }
        : {}),
    ...(mergeStringLists(base.synonyms, overlay.synonyms)
      ? { synonyms: mergeStringLists(base.synonyms, overlay.synonyms) }
      : {}),
    ...(overlay.description !== undefined
      ? { description: overlay.description }
      : base.description !== undefined
        ? { description: base.description }
        : {}),
    // Prefer an already-synced CMS id from either side.
    ...(overlay.externalId || base.externalId
      ? { externalId: overlay.externalId || base.externalId }
      : {}),
  };
}

function mergeVocabulary(
  base: TaxonomyVocabulary,
  overlay: TaxonomyVocabulary,
): TaxonomyVocabulary {
  const termMap = new Map<string, TaxonomyTerm>();
  for (const term of base.terms) termMap.set(term.id, term);
  for (const term of overlay.terms) {
    const existing = termMap.get(term.id);
    termMap.set(term.id, existing ? mergeTerm(existing, term) : term);
  }

  return {
    id: base.id,
    label: overlay.label || base.label,
    ...(overlay.required !== undefined
      ? { required: overlay.required }
      : base.required !== undefined
        ? { required: base.required }
        : {}),
    ...(overlay.multiSelect !== undefined
      ? { multiSelect: overlay.multiSelect }
      : base.multiSelect !== undefined
        ? { multiSelect: base.multiSelect }
        : {}),
    ...(overlay.allowNewTerms !== undefined
      ? { allowNewTerms: overlay.allowNewTerms }
      : base.allowNewTerms !== undefined
        ? { allowNewTerms: base.allowNewTerms }
        : {}),
    terms: [...termMap.values()],
  };
}

/**
 * Merge two controlled registries. `base` is the controlled source of truth
 * (typically a Git-managed taxonomy.yaml); `overlay` wins on conflicting
 * vocabulary flags / labels and supplies additional terms or externalIds.
 */
export function mergeTaxonomyRegistries(
  base: TaxonomyRegistry,
  overlay: TaxonomyRegistry,
): TaxonomyRegistry {
  const vocabMap = new Map<string, TaxonomyVocabulary>();
  for (const vocab of base.vocabularies) vocabMap.set(vocab.id, vocab);
  for (const vocab of overlay.vocabularies) {
    const existing = vocabMap.get(vocab.id);
    vocabMap.set(vocab.id, existing ? mergeVocabulary(existing, vocab) : vocab);
  }
  return { version: 1, vocabularies: [...vocabMap.values()] };
}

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
