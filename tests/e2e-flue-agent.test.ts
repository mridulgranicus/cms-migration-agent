import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { sqlite, start, type Flue } from "@flue/runtime/node";
import { createFlueClient } from "@flue/sdk";
import { serve } from "@hono/node-server";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resolve } from "node:path";
import {
  clearProjectRuntimes,
  registerProjectRuntime,
  resetAppConfigForTests,
  UniversalMigrationAgent,
} from "@cms-migrator/flue-engine";
import { HerokuSourceAdapter } from "@cms-migrator/source-heroku";
import { createDefaultDrupalComponentRegistry } from "@cms-migrator/target-drupal";
import { HeadlessJsonTargetAdapter } from "@cms-migrator/target-headless-json";

import { createMigrationHonoApp } from "../apps/server/src/app.js";

const EXAMPLE_TAXONOMY = resolve(process.cwd(), "examples/drupal-sdc/taxonomy.yaml");

describe("FLUE UniversalMigrationAgent End-to-End (plan -> verify -> Heroku extract -> taxonomy -> headless draft + approval gate)", () => {
  let flue: Flue;
  let appServer: ReturnType<typeof serve>;
  let appPort = 0;
  let headlessTarget: HeadlessJsonTargetAdapter;

  const faux = fauxProvider({
    provider: "faux",
    models: [{ id: "orchestrator" }],
  });

  beforeAll(async () => {
    resetAppConfigForTests({
      NODE_ENV: "test",
      FLUE_ORCHESTRATOR_MODEL: "faux/orchestrator",
    });

    headlessTarget = await new HeadlessJsonTargetAdapter({
      componentRegistry: createDefaultDrupalComponentRegistry(),
      taxonomyFilePath: EXAMPLE_TAXONOMY,
    }).ready();

    const herokuSource = new HerokuSourceAdapter({
      legacyOrigin: "https://legacy.example.org",
      queryPostgres: async () => [
        {
          id: "101",
          slug: "/parks",
          title: "City Parks",
          body_html: "<p>Open daily 6am-10pm.</p><script>bad()</script>",
          tags: ["parks"],
        },
      ],
    });

    clearProjectRuntimes();
    registerProjectRuntime({
      projectId: "proj-heroku-to-aws",
      name: "Heroku to Drupal/Headless",
      rootDomain: "legacy.example.org",
      sourceAdapters: new Map([["source-heroku", herokuSource]]),
      targetAdapter: headlessTarget,
      taxonomyFilePath: EXAMPLE_TAXONOMY,
    });

    flue = await start({
      db: sqlite(":memory:"),
      agents: [UniversalMigrationAgent],
      providers: [faux.provider],
    });

    const app = createMigrationHonoApp();
    appServer = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
    await new Promise<void>((r) => appServer.once("listening", r));
    appPort = (appServer.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((r) => appServer.close(() => r()));
    await flue.stop();
    clearProjectRuntimes();
  });

  it("gates execution tools until plan verification passes, migrates a Heroku record into Canonical IR, and pauses deletes for operator approval", async () => {
    const convId = "conv-e2e-1";
    const sourceUrl = "https://legacy.example.org/parks";

    faux.setResponses([
      // Turn 1: create plan + verify it
      fauxAssistantMessage([
        fauxToolCall("create_or_update_plan", {
          goal: "Migrate Heroku parks page into Canonical IR",
          source_url: sourceUrl,
          source_adapter: "source-heroku",
          target_cms: "headless-json",
          steps: [
            { id: "s1", title: "Extract from Heroku", toolOrSkill: "extract_source_content", inputs: { url: sourceUrl } },
            { id: "s2", title: "Load optional taxonomy file", toolOrSkill: "load_taxonomy_manifest" },
            { id: "s3", title: "Classify taxonomy", toolOrSkill: "classify_taxonomy" },
            { id: "s4", title: "Validate Canonical IR", toolOrSkill: "validate_canonical_ir" },
            { id: "s5", title: "Upsert target draft", toolOrSkill: "upsert_target_draft" },
          ],
        }),
      ]),
      fauxAssistantMessage([fauxToolCall("verify_plan", {})]),
      fauxAssistantMessage([fauxText("Plan verified.")]),
      // Handoff turn: execution tools are now mounted!
      fauxAssistantMessage([
        fauxToolCall("extract_source_content", { adapter: "source-heroku", recordId: "101" }),
        fauxToolCall("load_taxonomy_manifest", {}),
        fauxToolCall("classify_taxonomy", {
          assignments: [
            { vocabularyId: "topic", termIds: ["parks-recreation"], confidence: 0.96 },
            { vocabularyId: "audience", termIds: ["residents"], confidence: 0.95 },
          ],
        }),
      ]),
      fauxAssistantMessage([
        fauxToolCall("validate_canonical_ir", {
          document: {
            schemaVersion: "1.0",
            documentId: "heroku-101",
            meta: {
              title: "City Parks",
              slug: "/parks",
              contentType: "page",
              locale: "en",
              canonicalSourceUrl: sourceUrl,
              legacySourceType: "heroku_postgres",
            },
            taxonomy: [
              { vocabularyId: "topic", termIds: ["parks-recreation"], confidence: 0.96 },
              { vocabularyId: "audience", termIds: ["residents"], confidence: 0.95 },
            ],
            blocks: [
              { id: "b1", type: "hero", props: { heading: "City Parks" } },
              { id: "b2", type: "rich_text", props: { html: "<p>Open daily 6am-10pm.</p>" } },
            ],
            media: [],
            redirects: [{ fromPath: "/parks", toPath: "/parks", statusCode: 301 }],
          },
        }),
      ]),
      fauxAssistantMessage([fauxToolCall("upsert_target_draft", {})]),
      fauxAssistantMessage([fauxText("Draft heroku-101 created.")]),
    ]);

    const client = createFlueClient({
      url: `http://127.0.0.1:${appPort}/api/agents/migration/${convId}`,
    });

    const admission = await client.send({
      message: { kind: "user", body: "Migrate Heroku record 101" },
      initialData: { projectId: "proj-heroku-to-aws" },
    });
    const reply = await client.read(admission);

    expect(reply.text).toContain("Draft heroku-101 created.");
    expect(headlessTarget.drafts.has("heroku-101")).toBe(true);

    // Now test human-in-the-loop destructive approval gate via POST /api/approvals/:conversationId
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall(
          "delete_target_draft",
          { targetId: "heroku-101", reason: "Superseded" },
          { id: "tc_del_101" },
        ),
      ]),
    ]);

    let capturedApprovalId = "";
    const delAdmission = await client.send({
      message: { kind: "user", body: "Delete draft heroku-101" },
    });
    await client.read(delAdmission, {
      onEvent: (chunk) => {
        if (chunk.type === "data-part" && chunk.name === "approval-request") {
          const rec = chunk.data as { approvalId: string; status: string };
          if (rec.status === "pending") capturedApprovalId = rec.approvalId;
        }
      },
    });

    // Turn terminated BEFORE deleting!
    expect(capturedApprovalId).toBe("tc_del_101");
    expect(headlessTarget.drafts.has("heroku-101")).toBe(true);

    // Operator approves out-of-band -> executes delete and resumes agent
    faux.setResponses([fauxAssistantMessage("Draft heroku-101 deleted after approval.")]);
    const approveRes = await fetch(`http://127.0.0.1:${appPort}/api/approvals/${convId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approvalId: capturedApprovalId, decision: "approve", approver: "alice" }),
    });
    expect(approveRes.status).toBe(202);
    const { submissionId } = (await approveRes.json()) as { submissionId: string };
    const resumed = await client.read(submissionId);
    expect(resumed.text).toContain("deleted after approval");
    expect(headlessTarget.drafts.has("heroku-101")).toBe(false);
  });
});
