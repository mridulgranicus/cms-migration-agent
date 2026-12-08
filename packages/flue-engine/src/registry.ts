import type { SourceAdapter, TargetCmsAdapter } from "@cms-migrator/core-ir";

export type RegisteredProjectRuntime = {
  projectId: string;
  name: string;
  rootDomain?: string;
  sourceAdapters: Map<string, SourceAdapter>;
  targetAdapter: TargetCmsAdapter;
};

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
