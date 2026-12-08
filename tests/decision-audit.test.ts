import { describe, expect, it, beforeEach } from "vitest";

import {
  InMemoryDecisionAuditStore,
  createDecisionAuditTools,
  resetGlobalDecisionAuditStoreForTests,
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

describe("decision audit trail", () => {
  beforeEach(() => {
    resetGlobalDecisionAuditStoreForTests();
  });

  it("records decisions, seals IR, and recreates via reuse_ir", async () => {
    const store = new InMemoryDecisionAuditStore();
    const files = new Map<string, string>();
    const harness = mockHarness(files);
    const tools = createDecisionAuditTools({
      projectId: "proj-1",
      conversationId: "conv-1",
      store,
    });
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

    const opened = (await byName.begin_decision_trail!.run(
      toolCtx(harness, { sourceUrl: "https://legacy.example.org/parks" }) as never,
    )) as { output: { trailId: string } };
    const trailId = opened.output.trailId;
    expect(trailId).toMatch(/^trail_/);
    expect(files.has("/workspace/audit/trail.json")).toBe(true);

    await byName.record_migration_decision!.run(
      toolCtx(harness, {
        trailId,
        kind: "content_type_selected",
        summary: "Chose page",
        rationale: "General informational page",
        skillName: "drupal-content-type-selector",
        payload: { contentType: "page", pageKind: "informational" },
      }) as never,
    );

    await byName.record_migration_decision!.run(
      toolCtx(harness, {
        trailId,
        kind: "blocks_mapped",
        summary: "Mapped hero + rich_text",
        payload: { blockTypes: ["hero", "rich_text"] },
      }) as never,
    );

    const doc = {
      schemaVersion: "1.0",
      documentId: "doc-parks",
      meta: {
        title: "City Parks",
        slug: "/parks",
        contentType: "page",
        locale: "en",
        canonicalSourceUrl: "https://legacy.example.org/parks",
        legacySourceType: "web_scrape",
      },
      taxonomy: [],
      blocks: [{ id: "b1", type: "hero", props: { heading: "City Parks" } }],
      media: [],
      redirects: [],
      provenance: { decisionTrailId: trailId },
    };
    files.set("/workspace/ir/document.json", JSON.stringify(doc));

    const sealed = (await byName.seal_decision_trail!.run(
      toolCtx(harness, { trailId, targetEntityId: "node-1" }) as never,
    )) as { output: { status: string; sealedDocumentId?: string } };
    expect(sealed.output.status).toBe("sealed");
    expect(sealed.output.sealedDocumentId).toBe("doc-parks");

    files.delete("/workspace/ir/document.json");
    const recreate = (await byName.prepare_recreate_from_trail!.run(
      toolCtx(harness, { trailId, mode: "reuse_ir" }) as never,
    )) as { output: { ok: boolean; irFile: string } };
    expect(recreate.output.ok).toBe(true);
    const restored = JSON.parse(files.get("/workspace/ir/document.json")!);
    expect(restored.documentId).toBe("doc-parks");
    expect(restored.provenance.recreateMode).toBe("reuse_ir");
    expect(files.has("/workspace/audit/decision-journal.md")).toBe(true);

    const listed = (await byName.list_decision_trails!.run(
      toolCtx(harness, { sourceUrl: "https://legacy.example.org/parks" }) as never,
    )) as { output: { count: number } };
    expect(listed.output.count).toBe(1);
  });

  it("opens a new trail in redecide mode linked to the prior trail", async () => {
    const store = new InMemoryDecisionAuditStore();
    const files = new Map<string, string>();
    const harness = mockHarness(files);
    const tools = createDecisionAuditTools({ projectId: "proj-1", store });
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

    const opened = (await byName.begin_decision_trail!.run(
      toolCtx(harness, { sourceUrl: "https://legacy.example.org/a" }) as never,
    )) as { output: { trailId: string } };

    await store.sealTrail({
      trailId: opened.output.trailId,
      sealedDocument: { documentId: "x", blocks: [] },
      sealedDocumentId: "x",
    });

    const prep = (await byName.prepare_recreate_from_trail!.run(
      toolCtx(harness, { trailId: opened.output.trailId, mode: "redecide" }) as never,
    )) as { output: { ok: boolean; newTrailId: string; sourceTrailId: string } };

    expect(prep.output.ok).toBe(true);
    expect(prep.output.newTrailId).not.toBe(opened.output.trailId);
    const next = await store.getTrail(prep.output.newTrailId);
    expect(next?.recreateOfTrailId).toBe(opened.output.trailId);
    expect(next?.decisions.some((d) => d.kind === "recreate_prepared")).toBe(true);
  });
});
