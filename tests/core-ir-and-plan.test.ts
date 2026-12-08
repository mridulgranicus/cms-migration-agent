import { describe, expect, it } from "vitest";

import {
  checkSourceUrlAgainstRootDomain,
  parseCanonicalDocument,
  validateBlocksAgainstRegistry,
  validateTaxonomyAssignments,
  verifyMigrationPlan,
  type ComponentRegistry,
  type MigrationPlanDocument,
  type PlanVerificationContext,
  type TaxonomyRegistry,
} from "@cms-migrator/core-ir";

const TAXONOMY: TaxonomyRegistry = {
  version: 1,
  vocabularies: [
    {
      id: "topic",
      label: "Topic",
      required: true,
      multiSelect: true,
      allowNewTerms: false,
      terms: [
        { id: "parks-recreation", label: "Parks & Recreation" },
        { id: "public-safety", label: "Public Safety" },
      ],
    },
    {
      id: "content_category",
      label: "Content Category",
      required: false,
      multiSelect: false,
      allowNewTerms: true,
      terms: [{ id: "service-guide", label: "Service Guide" }],
    },
  ],
};

const REGISTRY: ComponentRegistry = {
  version: 1,
  designSystem: "drupal_sdc",
  components: [
    { irBlockType: "hero", componentId: "drupal_sdc:hero", name: "Hero", requiredProps: ["heading"] },
    { irBlockType: "rich_text", componentId: "drupal_sdc:rich_text", name: "Rich Text", requiredProps: ["html"] },
  ],
};

describe("Canonical IR, Taxonomy & Component Registry", () => {
  it("parses a valid headless-ready CanonicalDocument", () => {
    const doc = parseCanonicalDocument({
      schemaVersion: "1.0",
      documentId: "doc-1",
      meta: {
        title: "City Parks",
        slug: "/parks",
        contentType: "page",
        locale: "en",
        canonicalSourceUrl: "https://legacy.example.org/parks",
        legacySourceType: "heroku_postgres",
      },
      taxonomy: [{ vocabularyId: "topic", termIds: ["parks-recreation"], confidence: 0.94 }],
      blocks: [
        { id: "b1", type: "hero", props: { heading: "City Parks" } },
        { id: "b2", type: "rich_text", props: { html: "<p>Welcome.</p>" } },
      ],
      media: [],
      redirects: [{ fromPath: "/old-parks", toPath: "/parks", statusCode: 301 }],
    });
    expect(doc.blocks).toHaveLength(2);
    expect(validateBlocksAgainstRegistry(doc.blocks, REGISTRY).ok).toBe(true);
    expect(validateTaxonomyAssignments(doc.taxonomy, TAXONOMY).ok).toBe(true);
  });

  it("rejects unregistered components and duplicate block ids", () => {
    const res = validateBlocksAgainstRegistry(
      [
        { id: "b1", type: "hero", props: { heading: "Hi" } },
        { id: "b1", type: "callout", props: { tone: "info", bodyHtml: "<p>Note</p>" } },
      ],
      REGISTRY,
    );
    expect(res.ok).toBe(false);
    expect(res.errors.join("\n")).toMatch(/Duplicate block id/);
    expect(res.errors.join("\n")).toMatch(/not registered/);
  });

  it("enforces controlled taxonomy vocabularies and flags low-confidence/new terms for human review", () => {
    const bad = validateTaxonomyAssignments(
      [{ vocabularyId: "topic", termIds: ["made-up"], confidence: 0.9 }],
      TAXONOMY,
    );
    expect(bad.ok).toBe(false);
    expect(bad.errors.join("\n")).toMatch(/does not exist/);

    const review = validateTaxonomyAssignments(
      [
        { vocabularyId: "topic", termIds: ["parks-recreation"], confidence: 0.6 },
        {
          vocabularyId: "content_category",
          termIds: ["service-guide"],
          confidence: 0.9,
          proposedNewTerms: ["faq-hub"],
        },
      ],
      TAXONOMY,
      0.75,
    );
    expect(review.ok).toBe(true);
    expect(review.needsHumanReview).toHaveLength(2);
  });
});

describe("CMS-agnostic plan verification", () => {
  const ctx: PlanVerificationContext = {
    knownTools: new Set(["extract_source_content", "upsert_target_draft", "delete_target_draft"]),
    knownSkills: new Set(["planner"]),
    clientToolNames: new Set(),
    destructiveTools: new Set(["delete_target_draft"]),
    sourceBoundTools: new Set(["extract_source_content"]),
    rootDomain: "legacy.example.org",
  };

  it("enforces exact/www rootDomain, unknown tools, and source-URL lock", () => {
    expect(checkSourceUrlAgainstRootDomain("https://www.legacy.example.org/p", "legacy.example.org").ok).toBe(true);
    expect(checkSourceUrlAgainstRootDomain("https://sub.legacy.example.org/p", "legacy.example.org").ok).toBe(false);

    const badPlan: MigrationPlanDocument = {
      version: 1,
      goal: "Migrate parks",
      sourceUrl: "https://evil.example/parks",
      steps: [
        {
          id: "s1",
          title: "Bogus",
          toolOrSkill: "unknown_tool",
          inputs: { url: "https://evil.example/other" },
          expectedOutputs: [],
          status: "pending",
        },
      ],
      risks: [],
      updatedAt: new Date().toISOString(),
    };
    const snap = verifyMigrationPlan(badPlan, { ...ctx, lockedSourceUrl: "https://legacy.example.org/parks" });
    expect(snap.ok).toBe(false);
    expect(snap.gaps.join("\n")).toMatch(/locked to/);
    expect(snap.gaps.join("\n")).toMatch(/source_host_not_allowed/);
    expect(snap.gaps.join("\n")).toMatch(/not a registered tool/);
  });
});
