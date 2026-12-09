"use agent";

import {
  bash,
  useDataWriter,
  useInitialData,
  useModel,
  useSandbox,
  useSkill,
  useTool,
  type AgentProps,
} from "@flue/runtime";
import { Bash, InMemoryFs } from "just-bash";
import * as v from "valibot";

import type { MigrationPlanDocument } from "@cms-migrator/core-ir";

import { getAppConfig } from "../config.js";
import { useApprovalGate, type PendingApprovalRecord } from "../hooks/use-approval-gate.js";
import { useMigrationPlan } from "../hooks/use-migration-plan.js";
import { registerConfiguredModelProviders } from "../models/provider-config.js";
import { getProjectRuntime } from "../registry.js";
import { createMigrationSkillDefinitions } from "../skills/catalog.js";
import { createUniversalMigrationTools } from "../tools/migration-tools.js";

// Also register here so `flue run` (agent-only load) picks up custom providers.
registerConfiguredModelProviders();

export const UniversalMigrationInitialDataSchema = v.object({
  conversationId: v.optional(v.string()),
  projectId: v.optional(v.string()),
  ownerPrincipalId: v.optional(v.string()),
  clientTools: v.optional(v.array(v.string())),
});

export type UniversalMigrationInitialData = v.InferOutput<
  typeof UniversalMigrationInitialDataSchema
>;

/**
 * CMS-agnostic Migration Agent built on FLUE.
 *
 * Works with any SourceAdapter (web scrape, Heroku Postgres/API) and any
 * TargetCmsAdapter (Drupal 10/11 Paragraphs + SDC, Headless JSON, Strapi, etc.)
 * via the Canonical IR + Taxonomy model.
 */
export function UniversalMigrationAgent(_props: AgentProps): string {
  const cfg = getAppConfig();
  const initial = useInitialData<UniversalMigrationInitialData>();
  const projectId = initial?.projectId;
  const runtime = getProjectRuntime(projectId);

  useModel(cfg.models.orchestrator);

  for (const skill of createMigrationSkillDefinitions()) {
    useSkill(skill);
  }

  const writePlanData = useDataWriter("plan") as (plan: MigrationPlanDocument) => void;
  const writeApprovalData = useDataWriter("approval-request") as (
    record: PendingApprovalRecord,
  ) => void;

  useSandbox(
    bash(() => new Bash({ fs: new InMemoryFs(), cwd: "/workspace" })),
    { cwd: "/workspace" },
  );

  const { planState, planVerified } = useMigrationPlan({
    projectId,
    writePlanData,
    clientToolNames: initial?.clientTools,
  });

  if (planVerified) {
    const tools = createUniversalMigrationTools({
      projectId,
      ...(initial?.conversationId ? { conversationId: initial.conversationId } : {}),
    });
    for (const tool of tools) {
      useTool(tool);
    }
  }

  useApprovalGate({
    projectId,
    planVerified,
    writeApprovalData,
  });

  const targetCms = runtime?.targetAdapter.cmsType ?? "unconfigured";
  const phase = planVerified ? "EXECUTING" : "PLANNING";

  return [
    "You are a CMS-agnostic content migration agent producing headless-ready Canonical IR.",
    `Current phase: ${phase}. Target CMS: ${targetCms}.`,
    "Rules:",
    "1. Before calling any execution tool, create a plan with `create_or_update_plan` and verify it with `verify_plan`.",
    "2. For Drupal (and all targets), always map content into approved reusable component blocks (Drupal SDC / Paragraphs). Never proprietary builders, Sigma layouts, or unstructured body-only dumps.",
    "3. For complex pages use interpretation tools: discover_page_regions → normalize_main_html → optional accordion/tables/links → map_html_to_ir_blocks (skills: page-region-discovery, semantic-html-normalizer, accordion-anatomy, table-classifier, link-optimizer).",
    targetCms === "drupal"
      ? "4. Drupal export: activate drupal-sdc-migration — selector → page-kind skill (drupal-article-blog | drupal-informational-page | drupal-layout-paragraphs) + drupal-media-files-views → drupal-sdc-author → drupal-ir-validator → upsert_target_draft (unpublished). Use <drupal-media>, media_embed, views_embed; flatten Layout Builder to Paragraphs/SDC."
      : "4. For non-Drupal targets, still emit Canonical IR with reusable component blocks validated against the project registry.",
    "5. Taxonomy is optional. If a taxonomy.yaml/json or non-empty registry is available, call `load_taxonomy_manifest` and classify against controlled terms.",
    "6. If no taxonomy manifest/registry is available, do not block: use your own intelligence with default page context (title, HTML, rawTags, structure) for best-effort IR taxonomy / proposed terms.",
    "7. All CMS writes must remain unpublished drafts; never attempt to auto-publish.",
    "8. Never retry a destructive action denied by a human operator.",
    "9. Audit: open `begin_decision_trail` early; `record_migration_decision` after content-type/page-kind/taxonomy/blocks/specialist choices; validate/upsert auto-link trail ids; `seal_decision_trail` (or upsert seal) for later `prepare_recreate_from_trail` (reuse_ir | redecide).",
    "10. Bulk: `create_migration_batch` → `add_batch_items` (URL list/CSV) → `start_migration_batch` → `claim_next_batch_item` per page → migrate → `update_batch_item`. Unknown types: `resolve_unknown_content_type` / drupal-unknown-content-type (fallback_general | propose_new | hold_for_review).",
    planState.plan?.sourceUrl ? `Locked source URL: ${planState.plan.sourceUrl}` : "",
    runtime?.taxonomyFilePath
      ? `Optional taxonomy file configured: ${runtime.taxonomyFilePath}`
      : "No taxonomy file configured — use AI default context for classification.",
  ]
    .filter(Boolean)
    .join("\n");
}

UniversalMigrationAgent.agentName = "universal-migration";
UniversalMigrationAgent.initialData = v.optional(UniversalMigrationInitialDataSchema);
UniversalMigrationAgent.durability = { maxAttempts: 5, timeoutMs: 3_600_000 };
