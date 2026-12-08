"use agent";

import {
  bash,
  useDataWriter,
  useInitialData,
  useModel,
  useSandbox,
  useTool,
  type AgentProps,
} from "@flue/runtime";
import { Bash, InMemoryFs } from "just-bash";
import * as v from "valibot";

import type { MigrationPlanDocument } from "@cms-migrator/core-ir";

import { getAppConfig } from "../config.js";
import { useApprovalGate, type PendingApprovalRecord } from "../hooks/use-approval-gate.js";
import { useMigrationPlan } from "../hooks/use-migration-plan.js";
import { getProjectRuntime } from "../registry.js";
import { createUniversalMigrationTools } from "../tools/migration-tools.js";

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
    const tools = createUniversalMigrationTools({ projectId });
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
    "2. Always map content into approved reusable component blocks (e.g. Drupal SDC / Paragraphs), never proprietary or Sigma layout markup.",
    "3. Always assign controlled taxonomy terms from the target registry before writing a draft.",
    "4. All CMS writes must remain unpublished drafts; never attempt to auto-publish.",
    "5. Never retry a destructive action denied by a human operator.",
    planState.plan?.sourceUrl ? `Locked source URL: ${planState.plan.sourceUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

UniversalMigrationAgent.agentName = "universal-migration";
UniversalMigrationAgent.initialData = v.optional(UniversalMigrationInitialDataSchema);
UniversalMigrationAgent.durability = { maxAttempts: 5, timeoutMs: 3_600_000 };
