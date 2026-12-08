import type { SourceAdapter, TargetCmsAdapter, TaxonomyRegistry } from "@cms-migrator/core-ir";

import type { DecisionAuditStore } from "./audit/decision-store.js";
import { getGlobalDecisionAuditStore } from "./audit/decision-store.js";

export type RegisteredProjectRuntime = {
  projectId: string;
  name: string;
  rootDomain?: string;
  sourceAdapters: Map<string, SourceAdapter>;
  targetAdapter: TargetCmsAdapter;
  /**
   * Optional host-path taxonomy manifest (YAML/JSON). Used as the default for
   * `load_taxonomy_manifest` when the agent does not pass an explicit path.
   */
  taxonomyFilePath?: string;
  /** Optional per-project decision audit store (defaults to process-global in-memory). */
  decisionAuditStore?: DecisionAuditStore;
};

export function resolveDecisionAuditStore(
  projectId: string | undefined,
): DecisionAuditStore {
  const rt = getProjectRuntime(projectId);
  return rt?.decisionAuditStore ?? getGlobalDecisionAuditStore();
}

/**
 * In-process project adapter registry.
 *
 * Keeps CMS credentials, OAuth clients, and DB connections on the host; tools
 * receive only a `projectId` and look up their bound adapters here.
 */
const projectRuntimes = new Map<string, RegisteredProjectRuntime>();

export function registerProjectRuntime(runtime: RegisteredProjectRuntime): void {
  projectRuntimes.set(runtime.projectId, runtime);
}

export function getProjectRuntime(projectId: string | undefined): RegisteredProjectRuntime | undefined {
  if (!projectId) return undefined;
  return projectRuntimes.get(projectId);
}

export function clearProjectRuntimes(): void {
  projectRuntimes.clear();
}

export function applyTaxonomyToProjectRuntime(
  projectId: string | undefined,
  registry: TaxonomyRegistry,
  options?: { merge?: boolean },
): TaxonomyRegistry {
  const rt = getProjectRuntime(projectId);
  if (!rt) {
    throw new Error(`No project runtime registered for projectId="${String(projectId)}".`);
  }
  if (typeof rt.targetAdapter.applyTaxonomyRegistry !== "function") {
    throw new Error(
      `Target adapter "${rt.targetAdapter.cmsType}" does not support runtime taxonomy manifests.`,
    );
  }
  return rt.targetAdapter.applyTaxonomyRegistry(registry, options);
}
