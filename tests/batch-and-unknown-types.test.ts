import { describe, expect, it, beforeEach } from "vitest";

import {
  resolveUnknownContentType,
  slugifyType,
} from "@cms-migrator/core-ir";
import {
  InMemoryBatchStore,
  createBatchTools,
  parseBatchIntakeText,
  resetGlobalBatchStoreForTests,
  getMigrationSkillCatalog,
  resetMigrationSkillCatalogForTests,
  KNOWN_SKILL_NAMES,
} from "@cms-migrator/flue-engine";

function mockHarness(files: Map<string, string>) {
  return {
    sandbox: {
      async readFile(path: string) {
        const v = files.get(path);
        if (v === undefined) throw new Error(`ENOENT: ${path}`);
        return v;
      },
      async writeFile(path: string, content: string) {
        files.set(path, content);
      },
    },
  };
}

function toolCtx(harness: ReturnType<typeof mockHarness>, data: Record<string, unknown>) {
  return {
    toolCallId: "test-call",
    log: { info() {}, warn() {}, error() {}, debug() {} },
    data,
    harness,
  };
}

describe("batch migration scaffold", () => {
  beforeEach(() => {
    resetGlobalBatchStoreForTests();
  });

  it("parses intake text and claims items through success", async () => {
    expect(
      parseBatchIntakeText(`
# comment
https://legacy.example.org/a
https://legacy.example.org/b,Parks,/services
https://legacy.example.org/c	Title C	/dept	101
not-a-url
`),
    ).toEqual([
      { sourceUrl: "https://legacy.example.org/a" },
      { sourceUrl: "https://legacy.example.org/b", titleHint: "Parks", parentPath: "/services" },
      {
        sourceUrl: "https://legacy.example.org/c",
        titleHint: "Title C",
        parentPath: "/dept",
        sourceRecordId: "101",
      },
    ]);

    const store = new InMemoryBatchStore();
    const files = new Map<string, string>();
    const harness = mockHarness(files);
    const tools = createBatchTools({ projectId: "proj-1", store });
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

    const created = (await byName.create_migration_batch!.run(
      toolCtx(harness, {
        name: "Sprint 1",
        unknownContentTypePolicy: "fallback_general",
      }) as never,
    )) as { output: { batchId: string } };

    await byName.add_batch_items!.run(
      toolCtx(harness, {
        batchId: created.output.batchId,
        intakeText: "https://legacy.example.org/a\nhttps://legacy.example.org/b\n",
      }) as never,
    );

    await byName.start_migration_batch!.run(
      toolCtx(harness, { batchId: created.output.batchId }) as never,
    );

    const claim1 = (await byName.claim_next_batch_item!.run(
      toolCtx(harness, { batchId: created.output.batchId }) as never,
    )) as { output: { empty: boolean; item: { itemId: string; sourceUrl: string } } };
    expect(claim1.output.empty).toBe(false);
    expect(claim1.output.item.sourceUrl).toBe("https://legacy.example.org/a");

    await byName.update_batch_item!.run(
      toolCtx(harness, {
        batchId: created.output.batchId,
        itemId: claim1.output.item.itemId,
        status: "succeeded",
        contentType: "page",
        contentTypeResolution: "fallback_general",
        documentId: "doc-a",
        targetEntityId: "node-a",
      }) as never,
    );

    const claim2 = (await byName.claim_next_batch_item!.run(
      toolCtx(harness, { batchId: created.output.batchId }) as never,
    )) as { output: { item: { sourceUrl: string } } };
    expect(claim2.output.item.sourceUrl).toBe("https://legacy.example.org/b");
  });
});

describe("unknown content type resolution", () => {
  it("falls back to general page type without inventing schema ids", () => {
    const result = resolveUnknownContentType({
      contentTypes: [
        { id: "article", label: "Article" },
        { id: "page", label: "Basic page" },
      ],
      policy: "fallback_general",
      proposedTypeId: "council_venue",
    });
    expect(result.contentType).toBe("page");
    expect(result.resolution).toBe("fallback_general");
    expect(result.warnings).toContain("content_type_fallback_general");
  });

  it("proposes a new type while keeping write target schema-known", () => {
    const result = resolveUnknownContentType({
      contentTypes: [{ id: "page", label: "Page" }],
      policy: "propose_new",
      proposedTypeId: "Special Venue!",
      proposedLabel: "Special Venue",
    });
    expect(result.proposedTypeId).toBe(slugifyType("Special Venue!"));
    expect(result.contentType).toBe("page");
    expect(result.requiresHumanReview).toBe(true);
    expect(result.resolution).toBe("proposed_unknown");
  });

  it("holds for review when policy requires it", () => {
    const result = resolveUnknownContentType({
      contentTypes: [{ id: "page" }],
      policy: "hold_for_review",
    });
    expect(result.resolution).toBe("held_for_review");
    expect(result.requiresHumanReview).toBe(true);
  });

  it("registers drupal-unknown-content-type skill", () => {
    resetMigrationSkillCatalogForTests();
    expect(getMigrationSkillCatalog().has("drupal-unknown-content-type")).toBe(true);
    expect(KNOWN_SKILL_NAMES.has("drupal-unknown-content-type")).toBe(true);
  });
});
