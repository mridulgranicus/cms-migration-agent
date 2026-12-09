import { randomUUID } from "node:crypto";

import {
  computeBatchStats,
  type BatchItem,
  type BatchItemStatus,
  type BatchStatus,
  type ContentTypeResolution,
  type MigrationBatch,
  type UnknownContentTypePolicy,
} from "@cms-migrator/core-ir";

export type CreateBatchInput = {
  projectId: string;
  name: string;
  defaultSourceAdapter?: string;
  unknownContentTypePolicy?: UnknownContentTypePolicy;
};

export type AddBatchItemsInput = {
  batchId: string;
  items: Array<{
    sourceUrl: string;
    sourceRecordId?: string;
    titleHint?: string;
    parentPath?: string;
  }>;
};

export type UpdateBatchItemInput = {
  batchId: string;
  itemId: string;
  status?: BatchItemStatus;
  conversationId?: string;
  trailId?: string;
  documentId?: string;
  targetEntityId?: string;
  contentType?: string;
  contentTypeResolution?: ContentTypeResolution;
  proposedContentType?: string;
  pageKind?: string;
  error?: string;
  notes?: string;
};

export interface BatchStore {
  createBatch(input: CreateBatchInput): Promise<MigrationBatch>;
  getBatch(batchId: string): Promise<MigrationBatch | undefined>;
  listBatches(projectId: string, limit?: number): Promise<MigrationBatch[]>;
  addItems(input: AddBatchItemsInput): Promise<MigrationBatch>;
  claimNextItem(batchId: string): Promise<BatchItem | undefined>;
  updateItem(input: UpdateBatchItemInput): Promise<BatchItem>;
  setBatchStatus(batchId: string, status: BatchStatus): Promise<MigrationBatch>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function refresh(batch: MigrationBatch): MigrationBatch {
  batch.stats = computeBatchStats(batch.items);
  batch.updatedAt = nowIso();
  return batch;
}

export class InMemoryBatchStore implements BatchStore {
  readonly batches = new Map<string, MigrationBatch>();

  async createBatch(input: CreateBatchInput): Promise<MigrationBatch> {
    const ts = nowIso();
    const batch: MigrationBatch = {
      batchId: `batch_${randomUUID()}`,
      projectId: input.projectId,
      name: input.name,
      status: "draft",
      ...(input.defaultSourceAdapter
        ? { defaultSourceAdapter: input.defaultSourceAdapter }
        : {}),
      ...(input.unknownContentTypePolicy
        ? { unknownContentTypePolicy: input.unknownContentTypePolicy }
        : { unknownContentTypePolicy: "fallback_general" }),
      createdAt: ts,
      updatedAt: ts,
      items: [],
      stats: computeBatchStats([]),
    };
    this.batches.set(batch.batchId, batch);
    return structuredClone(batch);
  }

  async getBatch(batchId: string): Promise<MigrationBatch | undefined> {
    const batch = this.batches.get(batchId);
    return batch ? structuredClone(batch) : undefined;
  }

  async listBatches(projectId: string, limit = 50): Promise<MigrationBatch[]> {
    return [...this.batches.values()]
      .filter((b) => b.projectId === projectId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit)
      .map((b) => structuredClone(b));
  }

  async addItems(input: AddBatchItemsInput): Promise<MigrationBatch> {
    const batch = this.batches.get(input.batchId);
    if (!batch) throw new Error(`Unknown batch "${input.batchId}".`);
    if (batch.status === "completed" || batch.status === "cancelled") {
      throw new Error(`Cannot add items to ${batch.status} batch.`);
    }
    const existing = new Set(batch.items.map((i) => i.sourceUrl));
    const ts = nowIso();
    for (const row of input.items) {
      const url = row.sourceUrl.trim();
      if (!url || existing.has(url)) continue;
      existing.add(url);
      batch.items.push({
        itemId: `bitem_${randomUUID()}`,
        batchId: batch.batchId,
        sourceUrl: url,
        ...(row.sourceRecordId ? { sourceRecordId: row.sourceRecordId } : {}),
        ...(row.titleHint ? { titleHint: row.titleHint } : {}),
        ...(row.parentPath ? { parentPath: row.parentPath } : {}),
        status: "pending",
        createdAt: ts,
        updatedAt: ts,
      });
    }
    if (batch.status === "draft" && batch.items.length > 0) {
      // stay draft until start; items are pending
    }
    refresh(batch);
    this.batches.set(batch.batchId, batch);
    return structuredClone(batch);
  }

  async claimNextItem(batchId: string): Promise<BatchItem | undefined> {
    const batch = this.batches.get(batchId);
    if (!batch) throw new Error(`Unknown batch "${batchId}".`);
    if (batch.status === "draft") {
      batch.status = "running";
    }
    if (batch.status !== "running") return undefined;
    const item = batch.items.find((i) => i.status === "pending" || i.status === "queued");
    if (!item) {
      // auto-complete when nothing left running/pending
      const active = batch.items.some(
        (i) => i.status === "running" || i.status === "pending" || i.status === "queued",
      );
      if (!active && batch.items.length > 0) {
        batch.status = batch.items.some((i) => i.status === "failed") ? "failed" : "completed";
        refresh(batch);
        this.batches.set(batch.batchId, batch);
      }
      return undefined;
    }
    item.status = "running";
    item.updatedAt = nowIso();
    refresh(batch);
    this.batches.set(batch.batchId, batch);
    return structuredClone(item);
  }

  async updateItem(input: UpdateBatchItemInput): Promise<BatchItem> {
    const batch = this.batches.get(input.batchId);
    if (!batch) throw new Error(`Unknown batch "${input.batchId}".`);
    const item = batch.items.find((i) => i.itemId === input.itemId);
    if (!item) throw new Error(`Unknown batch item "${input.itemId}".`);
    if (input.status) item.status = input.status;
    if (input.conversationId !== undefined) item.conversationId = input.conversationId;
    if (input.trailId !== undefined) item.trailId = input.trailId;
    if (input.documentId !== undefined) item.documentId = input.documentId;
    if (input.targetEntityId !== undefined) item.targetEntityId = input.targetEntityId;
    if (input.contentType !== undefined) item.contentType = input.contentType;
    if (input.contentTypeResolution !== undefined) {
      item.contentTypeResolution = input.contentTypeResolution;
    }
    if (input.proposedContentType !== undefined) {
      item.proposedContentType = input.proposedContentType;
    }
    if (input.pageKind !== undefined) item.pageKind = input.pageKind;
    if (input.error !== undefined) item.error = input.error;
    if (input.notes !== undefined) item.notes = input.notes;
    item.updatedAt = nowIso();
    refresh(batch);
    this.batches.set(batch.batchId, batch);
    return structuredClone(item);
  }

  async setBatchStatus(batchId: string, status: BatchStatus): Promise<MigrationBatch> {
    const batch = this.batches.get(batchId);
    if (!batch) throw new Error(`Unknown batch "${batchId}".`);
    batch.status = status;
    refresh(batch);
    this.batches.set(batch.batchId, batch);
    return structuredClone(batch);
  }
}

const globalBatchStore = new InMemoryBatchStore();

export function getGlobalBatchStore(): BatchStore {
  return globalBatchStore;
}

export function resetGlobalBatchStoreForTests(): void {
  globalBatchStore.batches.clear();
}
