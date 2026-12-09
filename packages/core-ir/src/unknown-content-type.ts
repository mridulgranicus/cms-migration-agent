import * as v from "valibot";

/**
 * Resolve CMS content types when the selector cannot match a known specialty
 * or when the schema has no suitable general/default type.
 */

export const UnknownContentTypePolicySchema = v.picklist([
  "fallback_general",
  "propose_new",
  "hold_for_review",
]);

export type UnknownContentTypePolicy = v.InferOutput<typeof UnknownContentTypePolicySchema>;

export type ContentTypeCandidate = {
  id: string;
  label?: string;
  description?: string;
};

export type ResolveUnknownContentTypeInput = {
  contentTypes: readonly ContentTypeCandidate[];
  /** Preferred general ids in priority order. */
  generalTypeIds?: readonly string[];
  policy?: UnknownContentTypePolicy;
  /** User or specialist proposed machine name (not necessarily in schema). */
  proposedTypeId?: string;
  proposedLabel?: string;
  pageSignals?: {
    title?: string;
    sourceUrl?: string;
    rawTags?: string[];
  };
  rationale?: string;
};

export type UnknownContentTypeResult = {
  strategy: UnknownContentTypePolicy | "known_match";
  contentType: string | null;
  proposedTypeId?: string;
  proposedLabel?: string;
  pageKind: "article_blog" | "informational" | "layout_paragraphs" | "unknown";
  confidence: "high" | "medium" | "low";
  requiresHumanReview: boolean;
  resolution: "known" | "fallback_general" | "proposed_unknown" | "held_for_review";
  rationale: string;
  warnings: string[];
};

const DEFAULT_GENERAL_IDS = [
  "page",
  "basic_page",
  "landing_page",
  "information_page",
  "standard_page",
  "content_page",
] as const;

/**
 * Deterministic unknown / unmatched content-type resolution.
 * Never invents a type id that is used as a hard write target unless it exists
 * in `contentTypes` (proposals are separate fields for operator/CMS provisioning).
 */
export function resolveUnknownContentType(
  input: ResolveUnknownContentTypeInput,
): UnknownContentTypeResult {
  const warnings: string[] = [];
  const policy = input.policy ?? "fallback_general";
  const byId = new Map(input.contentTypes.map((c) => [c.id.toLowerCase(), c]));

  // Exact proposed match already in schema → known
  if (input.proposedTypeId) {
    const hit = byId.get(input.proposedTypeId.toLowerCase());
    if (hit) {
      return {
        strategy: "known_match",
        contentType: hit.id,
        pageKind: inferPageKind(hit.id, input.pageSignals),
        confidence: "high",
        requiresHumanReview: false,
        resolution: "known",
        rationale: input.rationale ?? `Matched proposed type "${hit.id}" in schema.`,
        warnings,
      };
    }
  }

  const generalIds = input.generalTypeIds?.length
    ? input.generalTypeIds
    : DEFAULT_GENERAL_IDS;
  let general: ContentTypeCandidate | undefined;
  for (const id of generalIds) {
    const hit = byId.get(id.toLowerCase());
    if (hit) {
      general = hit;
      break;
    }
  }
  if (!general) {
    // Heuristic: first type whose label/id contains "page" but not news/blog/article
    general = input.contentTypes.find((c) => {
      const key = `${c.id} ${c.label ?? ""}`.toLowerCase();
      return /\bpage\b/.test(key) && !/(news|blog|article|event|job)/.test(key);
    });
  }

  if (policy === "hold_for_review") {
    return {
      strategy: "hold_for_review",
      contentType: general?.id ?? null,
      ...(input.proposedTypeId ? { proposedTypeId: slugifyType(input.proposedTypeId) } : {}),
      ...(input.proposedLabel ? { proposedLabel: input.proposedLabel } : {}),
      pageKind: "unknown",
      confidence: "low",
      requiresHumanReview: true,
      resolution: "held_for_review",
      rationale:
        input.rationale ??
        "No confident content-type match; held for human review before draft upsert.",
      warnings: [
        ...warnings,
        "content_type_held_for_review",
        ...(general ? [] : ["no_general_content_type_in_schema"]),
      ],
    };
  }

  if (policy === "propose_new") {
    const proposed =
      (input.proposedTypeId && slugifyType(input.proposedTypeId)) ||
      proposeFromSignals(input.pageSignals) ||
      "migrated_custom_page";
    warnings.push("content_type_proposed_not_in_schema");
    if (!general) warnings.push("no_general_content_type_in_schema");
    return {
      strategy: "propose_new",
      contentType: general?.id ?? null,
      proposedTypeId: proposed,
      proposedLabel:
        input.proposedLabel ??
        input.pageSignals?.title ??
        proposed.replace(/_/g, " "),
      pageKind: inferPageKind(proposed, input.pageSignals),
      confidence: "low",
      requiresHumanReview: true,
      resolution: "proposed_unknown",
      rationale:
        input.rationale ??
        `Proposed new content type "${proposed}"; interim write type is ${general?.id ?? "none"}.`,
      warnings,
    };
  }

  // fallback_general
  if (!general) {
    return {
      strategy: "fallback_general",
      contentType: null,
      pageKind: "unknown",
      confidence: "low",
      requiresHumanReview: true,
      resolution: "held_for_review",
      rationale:
        input.rationale ??
        "No general/default content type in schema; cannot fallback — hold for review.",
      warnings: [...warnings, "no_general_content_type_in_schema"],
    };
  }

  return {
    strategy: "fallback_general",
    contentType: general.id,
    pageKind: "informational",
    confidence: "medium",
    requiresHumanReview: Boolean(input.proposedTypeId),
    resolution: "fallback_general",
    rationale:
      input.rationale ??
      `Fell back to general content type "${general.id}" for unmatched/unknown page shape.`,
    warnings: [
      ...warnings,
      "content_type_fallback_general",
      ...(input.proposedTypeId
        ? [`unmatched_proposal:${slugifyType(input.proposedTypeId)}`]
        : []),
    ],
  };
}

function inferPageKind(
  typeId: string,
  signals?: ResolveUnknownContentTypeInput["pageSignals"],
): UnknownContentTypeResult["pageKind"] {
  const key = `${typeId} ${signals?.title ?? ""} ${(signals?.rawTags ?? []).join(" ")}`.toLowerCase();
  if (/(article|blog|news)/.test(key)) return "article_blog";
  if (/(layout|landing|paragraph)/.test(key)) return "layout_paragraphs";
  if (/(page|info|service|about|policy)/.test(key)) return "informational";
  return "unknown";
}

function proposeFromSignals(
  signals?: ResolveUnknownContentTypeInput["pageSignals"],
): string | undefined {
  const path = signals?.sourceUrl
    ? (() => {
        try {
          return new URL(signals.sourceUrl!).pathname;
        } catch {
          return "";
        }
      })()
    : "";
  const seg = path.split("/").filter(Boolean)[0];
  if (seg && seg.length > 2 && seg.length < 40) return slugifyType(seg);
  if (signals?.rawTags?.[0]) return slugifyType(signals.rawTags[0]);
  return undefined;
}

export function slugifyType(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64) || "migrated_custom_page";
}
