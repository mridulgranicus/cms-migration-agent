import { randomUUID } from "node:crypto";

import type {
  DecisionEntry,
  DecisionKind,
  DecisionTrail,
  DecisionTrailStatus,
} from "@cms-migrator/core-ir";

export type OpenTrailInput = {
  projectId: string;
  sourceUrl: string;
  conversationId?: string;
  targetCmsType?: string;
  recreateOfTrailId?: string;
};

export type RecordDecisionInput = {
  trailId: string;
  kind: DecisionKind;
  summary: string;
  rationale?: string;
  skillName?: string;
  toolName?: string;
  modelId?: string;
  payload?: Record<string, unknown>;
};

export type SealTrailInput = {
  trailId: string;
  sealedDocument?: Record<string, unknown>;
  sealedDocumentId?: string;
  targetEntityId?: string;
  status?: Extract<DecisionTrailStatus, "sealed" | "recreated">;
};

/**
 * Durable (or in-process) store for migration decision trails.
 * Postgres schema: apps/server/src/sql/002_decision_audit.sql
 */
export interface DecisionAuditStore {
  openTrail(input: OpenTrailInput): Promise<DecisionTrail>;
  recordDecision(input: RecordDecisionInput): Promise<DecisionEntry>;
  getTrail(trailId: string): Promise<DecisionTrail | undefined>;
  listTrails(query: {
    projectId: string;
    sourceUrl?: string;
    limit?: number;
  }): Promise<DecisionTrail[]>;
  sealTrail(input: SealTrailInput): Promise<DecisionTrail>;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Default in-memory store (tests + single-process local). */
export class InMemoryDecisionAuditStore implements DecisionAuditStore {
  readonly trails = new Map<string, DecisionTrail>();

  async openTrail(input: OpenTrailInput): Promise<DecisionTrail> {
    const trailId = `trail_${randomUUID()}`;
    const ts = nowIso();
    const entry: DecisionEntry = {
      decisionId: `dec_${randomUUID()}`,
      trailId,
      kind: "trail_opened",
      recordedAt: ts,
      summary: input.recreateOfTrailId
        ? `Recreate trail opened from ${input.recreateOfTrailId}`
        : `Decision trail opened for ${input.sourceUrl}`,
      toolName: "begin_decision_trail",
      payload: {
        sourceUrl: input.sourceUrl,
        ...(input.recreateOfTrailId ? { recreateOfTrailId: input.recreateOfTrailId } : {}),
      },
    };
    const trail: DecisionTrail = {
      trailId,
      projectId: input.projectId,
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      sourceUrl: input.sourceUrl,
      ...(input.targetCmsType ? { targetCmsType: input.targetCmsType } : {}),
      status: "open",
      createdAt: ts,
      updatedAt: ts,
      decisions: [entry],
      ...(input.recreateOfTrailId ? { recreateOfTrailId: input.recreateOfTrailId } : {}),
    };
    this.trails.set(trailId, trail);
    return structuredClone(trail);
  }

  async recordDecision(input: RecordDecisionInput): Promise<DecisionEntry> {
    const trail = this.trails.get(input.trailId);
    if (!trail) throw new Error(`Unknown decision trail "${input.trailId}".`);
    const allowOnSealed = input.kind === "draft_upserted" || input.kind === "recreate_prepared";
    if (trail.status !== "open" && !allowOnSealed) {
      throw new Error(`Trail "${input.trailId}" is ${trail.status}; recreate to append new decisions.`);
    }
    const entry: DecisionEntry = {
      decisionId: `dec_${randomUUID()}`,
      trailId: input.trailId,
      kind: input.kind,
      recordedAt: nowIso(),
      summary: input.summary,
      ...(input.rationale ? { rationale: input.rationale } : {}),
      ...(input.skillName ? { skillName: input.skillName } : {}),
      ...(input.toolName ? { toolName: input.toolName } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.payload ? { payload: input.payload } : {}),
    };
    trail.decisions.push(entry);
    trail.updatedAt = entry.recordedAt;
    this.trails.set(trail.trailId, trail);
    return structuredClone(entry);
  }

  async getTrail(trailId: string): Promise<DecisionTrail | undefined> {
    const trail = this.trails.get(trailId);
    return trail ? structuredClone(trail) : undefined;
  }

  async listTrails(query: {
    projectId: string;
    sourceUrl?: string;
    limit?: number;
  }): Promise<DecisionTrail[]> {
    const limit = query.limit ?? 50;
    return [...this.trails.values()]
      .filter((t) => t.projectId === query.projectId)
      .filter((t) => (query.sourceUrl ? t.sourceUrl === query.sourceUrl : true))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit)
      .map((t) => structuredClone(t));
  }

  async sealTrail(input: SealTrailInput): Promise<DecisionTrail> {
    const trail = this.trails.get(input.trailId);
    if (!trail) throw new Error(`Unknown decision trail "${input.trailId}".`);
    trail.status = input.status ?? "sealed";
    trail.updatedAt = nowIso();
    if (input.sealedDocument) trail.sealedDocument = input.sealedDocument;
    if (input.sealedDocumentId) trail.sealedDocumentId = input.sealedDocumentId;
    if (input.targetEntityId) trail.targetEntityId = input.targetEntityId;
    this.trails.set(trail.trailId, trail);
    return structuredClone(trail);
  }
}

const globalStore = new InMemoryDecisionAuditStore();

export function getGlobalDecisionAuditStore(): DecisionAuditStore {
  return globalStore;
}

export function resetGlobalDecisionAuditStoreForTests(): void {
  globalStore.trails.clear();
}
