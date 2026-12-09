import { useAgentFinish, usePersistentState, useTool } from "@flue/runtime";
import * as v from "valibot";

import {
  verifyMigrationPlan,
  type MigrationPlanDocument,
  type PlanVerificationSnapshot,
} from "@cms-migrator/core-ir";

import { getProjectRuntime } from "../registry.js";
import { knownMigrationSkillNames } from "../skills/catalog.js";

export type MigrationPlanState = {
  plan: MigrationPlanDocument | null;
  verified: boolean;
};

export const PLAN_TOOL_NAMES = [
  "create_or_update_plan",
  "verify_plan",
  "patch_plan_steps",
  "replan_plan",
  "get_plan",
] as const;

export const EXECUTION_TOOL_NAMES = [
  "discover_target_schema",
  "extract_source_content",
  "discover_page_regions",
  "normalize_main_html",
  "propose_accordion_anatomy",
  "classify_decorative_tables",
  "optimize_link_labels",
  "map_html_to_ir_blocks",
  "load_taxonomy_manifest",
  "classify_taxonomy",
  "map_reusable_components",
  "validate_canonical_ir",
  "upsert_target_draft",
  "create_target_redirect",
  "begin_decision_trail",
  "record_migration_decision",
  "get_decision_trail",
  "list_decision_trails",
  "seal_decision_trail",
  "prepare_recreate_from_trail",
  "create_migration_batch",
  "add_batch_items",
  "list_migration_batches",
  "get_migration_batch",
  "start_migration_batch",
  "claim_next_batch_item",
  "update_batch_item",
  "set_migration_batch_status",
  "resolve_unknown_content_type",
] as const;

export const DESTRUCTIVE_TOOL_NAMES = ["delete_target_draft"] as const;

export const SOURCE_BOUND_TOOL_NAMES = ["extract_source_content"] as const;

export const KNOWN_SKILL_NAMES = knownMigrationSkillNames();

const KNOWN_TOOLS = new Set<string>([
  ...PLAN_TOOL_NAMES,
  ...EXECUTION_TOOL_NAMES,
  ...DESTRUCTIVE_TOOL_NAMES,
  "read",
  "write",
  "edit",
  "grep",
  "glob",
  "bash",
]);

const StepInputSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  title: v.pipe(v.string(), v.minLength(1)),
  toolOrSkill: v.pipe(v.string(), v.minLength(1)),
  inputs: v.optional(v.record(v.string(), v.string())),
  expectedOutputs: v.optional(v.array(v.string())),
  notes: v.optional(v.string()),
});

export function useMigrationPlan(options: {
  projectId: string | undefined;
  writePlanData: (plan: MigrationPlanDocument) => void;
  clientToolNames?: readonly string[];
}): {
  planState: MigrationPlanState;
  planVerified: boolean;
} {
  const [planState, setPlanState] = usePersistentState<MigrationPlanState>("migration-plan", {
    plan: null,
    verified: false,
  });
  const [handoffSent, setHandoffSent] = usePersistentState<boolean>("migration-plan-handoff", false);

  const runVerify = (
    plan: MigrationPlanDocument,
    lockedSourceUrl?: string,
  ): PlanVerificationSnapshot => {
    const runtime = getProjectRuntime(options.projectId);
    return verifyMigrationPlan(plan, {
      knownTools: KNOWN_TOOLS,
      knownSkills: KNOWN_SKILL_NAMES,
      clientToolNames: new Set(options.clientToolNames ?? []),
      destructiveTools: new Set(DESTRUCTIVE_TOOL_NAMES),
      sourceBoundTools: new Set(SOURCE_BOUND_TOOL_NAMES),
      rootDomain: runtime?.rootDomain,
      lockedSourceUrl,
    });
  };

  const persist = (next: MigrationPlanState) => {
    setPlanState(next);
    if (next.plan) options.writePlanData(next.plan);
  };

  useTool({
    name: "create_or_update_plan",
    description:
      "Save a draft migration plan. Never unlocks execution tools on its own — call verify_plan afterwards.",
    input: v.object({
      goal: v.pipe(v.string(), v.minLength(1)),
      source_url: v.optional(v.string()),
      source_adapter: v.optional(v.string()),
      target_cms: v.optional(v.string()),
      steps: v.array(StepInputSchema),
    }),
    run: async ({ data }) => {
      const lockedSourceUrl = planState.plan?.sourceUrl;
      const requestedSourceUrl = data.source_url?.trim() || lockedSourceUrl;
      const now = new Date().toISOString();
      const planDoc: MigrationPlanDocument = {
        version: 1,
        goal: data.goal.trim(),
        ...(requestedSourceUrl ? { sourceUrl: requestedSourceUrl } : {}),
        ...(data.source_adapter ? { sourceAdapter: data.source_adapter } : {}),
        ...(data.target_cms ? { targetCms: data.target_cms } : {}),
        steps: data.steps.map((s) => ({
          id: s.id,
          title: s.title,
          toolOrSkill: s.toolOrSkill,
          inputs: s.inputs ?? {},
          expectedOutputs: s.expectedOutputs ?? [],
          status: "pending",
          ...(s.notes ? { notes: s.notes } : {}),
        })),
        risks: [],
        updatedAt: now,
      };
      persist({ plan: planDoc, verified: false });
      return {
        output: {
          ok: true,
          verified: false,
          step_count: planDoc.steps.length,
          message: "Plan saved as draft. Call verify_plan to unlock execution tools.",
        },
      };
    },
  });

  useTool({
    name: "verify_plan",
    description:
      "Run real verification rules over the current plan (registered tools, source-URL lock, rootDomain policy, URL consistency). Unlocks execution tools only if all checks pass.",
    input: v.object({}),
    run: async () => {
      const current = planState.plan;
      if (!current || current.steps.length === 0) {
        return {
          output: {
            ok: false,
            verified: false,
            code: "no_plan",
            gaps: ["No plan exists. Call create_or_update_plan first."],
          },
        };
      }
      const snapshot = runVerify(current, planState.plan?.sourceUrl);
      const updated: MigrationPlanDocument = {
        ...current,
        risks: snapshot.risks,
        verification: snapshot,
        updatedAt: snapshot.checkedAt,
      };
      persist({ plan: updated, verified: snapshot.ok });
      if (!snapshot.ok) {
        return {
          output: {
            ok: false,
            verified: false,
            code: "plan_verification_failed",
            gaps: snapshot.gaps,
          },
        };
      }
      return {
        output: {
          ok: true,
          verified: true,
          step_count: updated.steps.length,
          risks: snapshot.risks,
        },
      };
    },
  });

  useTool({
    name: "patch_plan_steps",
    description:
      "Drop or replace steps in the current plan. If the plan was verified, re-runs verification and re-locks on failure.",
    input: v.object({
      dropStepIds: v.optional(v.array(v.string())),
      addSteps: v.optional(v.array(StepInputSchema)),
    }),
    run: async ({ data }) => {
      if (!planState.plan) {
        return { output: { ok: false, error: "No active plan." } };
      }
      const drop = new Set(data.dropStepIds ?? []);
      const kept = planState.plan.steps.filter((s) => !drop.has(s.id));
      const added = (data.addSteps ?? []).map((s) => ({
        id: s.id,
        title: s.title,
        toolOrSkill: s.toolOrSkill,
        inputs: s.inputs ?? {},
        expectedOutputs: s.expectedOutputs ?? [],
        status: "pending" as const,
        ...(s.notes ? { notes: s.notes } : {}),
      }));
      const edited: MigrationPlanDocument = {
        ...planState.plan,
        steps: [...kept, ...added],
        updatedAt: new Date().toISOString(),
      };
      if (!planState.verified) {
        persist({ plan: edited, verified: false });
        return { output: { ok: true, verified: false, step_count: edited.steps.length } };
      }
      const snap = runVerify(edited, planState.plan.sourceUrl);
      const finalPlan = { ...edited, verification: snap, risks: snap.risks, updatedAt: snap.checkedAt };
      persist({ plan: finalPlan, verified: snap.ok });
      return {
        output: {
          ok: snap.ok,
          verified: snap.ok,
          step_count: finalPlan.steps.length,
          ...(snap.ok ? {} : { gaps: snap.gaps }),
        },
      };
    },
  });

  useTool({
    name: "replan_plan",
    description: "Prune unneeded steps from an already verified plan and re-verify it.",
    input: v.object({
      dropStepIds: v.array(v.string()),
    }),
    run: async ({ data }) => {
      if (!planState.plan) return { output: { ok: false, error: "No active plan." } };
      if (!planState.verified) {
        return {
          output: {
            ok: false,
            code: "plan_not_verified",
            error: "Plan must be verified before calling replan_plan.",
          },
        };
      }
      const drop = new Set(data.dropStepIds);
      const edited: MigrationPlanDocument = {
        ...planState.plan,
        steps: planState.plan.steps.filter((s) => !drop.has(s.id)),
        updatedAt: new Date().toISOString(),
      };
      const snap = runVerify(edited, planState.plan.sourceUrl);
      const finalPlan = { ...edited, verification: snap, risks: snap.risks, updatedAt: snap.checkedAt };
      persist({ plan: finalPlan, verified: snap.ok });
      return {
        output: {
          ok: snap.ok,
          verified: snap.ok,
          remaining_steps: finalPlan.steps.map((s) => s.id),
          ...(snap.ok ? {} : { gaps: snap.gaps }),
        },
      };
    },
  });

  useTool({
    name: "get_plan",
    description: "Inspect the current migration plan and verification status.",
    input: v.object({}),
    run: async () => ({
      output: {
        verified: planState.verified,
        plan: planState.plan,
      },
    }),
  });

  // One-time executor handoff signal once a plan becomes verified.
  useAgentFinish(async ({ append }) => {
    if (planState.verified && !handoffSent) {
      setHandoffSent(true);
      append({
        kind: "signal",
        type: "executor-handoff",
        body: "Migration plan verified. Execution tools are now mounted; proceed step by step.",
      });
    }
  });

  return {
    planState,
    planVerified: planState.verified,
  };
}
