/**
 * CMS-agnostic migration plan model and deterministic verifier.
 *
 * Execution tools remain unmounted until `verifyMigrationPlan` returns `ok: true`.
 */

export type MigrationPlanStepStatus = "pending" | "in_progress" | "done" | "blocked";

export type MigrationPlanStep = {
  id: string;
  title: string;
  toolOrSkill: string;
  inputs: Record<string, string>;
  expectedOutputs: string[];
  status: MigrationPlanStepStatus;
  notes?: string;
};

export type PlanVerificationSnapshot = {
  checkedAt: string;
  ok: boolean;
  gaps: string[];
  risks: string[];
};

export type MigrationPlanDocument = {
  version: 1;
  goal: string;
  sourceUrl?: string;
  sourceAdapter?: string;
  targetCms?: string;
  steps: MigrationPlanStep[];
  risks: string[];
  verification?: PlanVerificationSnapshot;
  updatedAt: string;
};

export type PlanVerificationContext = {
  knownTools: ReadonlySet<string>;
  knownSkills: ReadonlySet<string>;
  clientToolNames: ReadonlySet<string>;
  destructiveTools: ReadonlySet<string>;
  sourceBoundTools: ReadonlySet<string>;
  /** Exact rootDomain policy (or its www twin). Required whenever `sourceUrl` is set. */
  rootDomain?: string;
  /** One-source-URL lock for this conversation. */
  lockedSourceUrl?: string;
};

export type HostCheckResult =
  | { ok: true; host: string }
  | {
      ok: false;
      code: "invalid_source_url" | "project_host_required" | "source_host_not_allowed";
      message: string;
    };

/** Exact host or its `www.` twin; never allows arbitrary subdomains. */
export function hostMatchesExactOrWww(hostname: string, rootDomain: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.$/, "");
  const r = rootDomain.trim().toLowerCase().replace(/\.$/, "");
  if (!h || !r) return false;
  const bare = r.startsWith("www.") ? r.slice(4) : r;
  return h === bare || h === `www.${bare}`;
}

export function checkSourceUrlAgainstRootDomain(
  rawUrl: string,
  rootDomain: string | undefined,
): HostCheckResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, code: "invalid_source_url", message: `Invalid source_url: ${rawUrl}` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, code: "invalid_source_url", message: `source_url must be http(s): ${rawUrl}` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, code: "invalid_source_url", message: "source_url must not contain credentials." };
  }
  const root = (rootDomain ?? "").trim().toLowerCase();
  if (!root) {
    return {
      ok: false,
      code: "project_host_required",
      message: "No project rootDomain is configured, so no source URL can be allowed.",
    };
  }
  const host = parsed.hostname.toLowerCase();
  if (!hostMatchesExactOrWww(host, root)) {
    return {
      ok: false,
      code: "source_host_not_allowed",
      message: `Source URL host "${host}" is outside the project's allowed rootDomain "${root}".`,
    };
  }
  return { ok: true, host };
}

const SOURCE_URL_INPUT_KEYS = ["url", "source_url"] as const;

export function verifyMigrationPlan(
  plan: MigrationPlanDocument,
  ctx: PlanVerificationContext,
): PlanVerificationSnapshot {
  const gaps: string[] = [];
  const risks: string[] = [];

  if (plan.version !== 1) gaps.push(`Unsupported plan version: ${String(plan.version)}`);
  if (typeof plan.goal !== "string" || plan.goal.trim() === "") gaps.push("goal must be non-empty");
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  if (steps.length < 1) gaps.push("steps must contain at least one step");

  const sourceUrl = typeof plan.sourceUrl === "string" ? plan.sourceUrl.trim() : "";

  if (ctx.lockedSourceUrl) {
    if (!sourceUrl) {
      gaps.push(`plan must keep the conversation's locked source URL ${ctx.lockedSourceUrl}`);
    } else if (sourceUrl !== ctx.lockedSourceUrl) {
      gaps.push(
        `conversation is locked to ${ctx.lockedSourceUrl}; plan source URL ${sourceUrl} is not allowed`,
      );
    }
  }

  if (sourceUrl) {
    const check = checkSourceUrlAgainstRootDomain(sourceUrl, ctx.rootDomain);
    if (!check.ok) gaps.push(`${check.code}: ${check.message}`);
  }

  const seenIds = new Set<string>();
  steps.forEach((step, i) => {
    const label = step.id?.trim() || String(i);
    if (!step.id || step.id.trim() === "") gaps.push(`steps[${i}] missing id`);
    else if (seenIds.has(step.id)) gaps.push(`duplicate step id "${step.id}"`);
    else seenIds.add(step.id);

    const name = typeof step.toolOrSkill === "string" ? step.toolOrSkill.trim() : "";
    if (!name) {
      gaps.push(`step "${label}" has empty toolOrSkill`);
      return;
    }

    const isTool = ctx.knownTools.has(name);
    const isClientTool = ctx.clientToolNames.has(name);
    if (!isTool && !isClientTool && !ctx.knownSkills.has(name)) {
      gaps.push(`step "${label}": toolOrSkill "${name}" is not a registered tool, skill, or client tool`);
    }
    if (isClientTool && !isTool) {
      risks.push(`step "${label}" uses client tool "${name}" (pauses the turn)`);
    }
    if (ctx.destructiveTools.has(name)) {
      risks.push(`step "${label}" uses destructive tool "${name}" (requires human approval)`);
    }
    if (ctx.sourceBoundTools.has(name) && !sourceUrl) {
      gaps.push(`step "${label}": "${name}" fetches a source URL, so the plan must set sourceUrl`);
    }

    const inputs = step.inputs && typeof step.inputs === "object" ? step.inputs : {};
    for (const key of SOURCE_URL_INPUT_KEYS) {
      const value = typeof inputs[key] === "string" ? inputs[key].trim() : "";
      if (!value || !/^https?:\/\//i.test(value)) continue;
      if (!sourceUrl) {
        gaps.push(`step "${label}": input "${key}" is a URL but the plan has no sourceUrl`);
      } else if (value !== sourceUrl) {
        gaps.push(`step "${label}": input "${key}"="${value}" differs from plan sourceUrl ${sourceUrl}`);
      }
    }
  });

  return {
    checkedAt: new Date().toISOString(),
    ok: gaps.length === 0,
    gaps,
    risks,
  };
}
