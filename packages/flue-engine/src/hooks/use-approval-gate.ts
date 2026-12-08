import {
  useAgentStart,
  useDelivery,
  usePersistentState,
  useTool,
} from "@flue/runtime";
import * as v from "valibot";

import { getProjectRuntime } from "../registry.js";

export type PendingApprovalRecord = {
  approvalId: string;
  kind: "delete_target_draft" | "taxonomy_review";
  args: Record<string, unknown>;
  status: "pending" | "approved" | "denied";
  createdAt: string;
  decidedBy?: string;
  decidedAt?: string;
  result?: Record<string, unknown>;
};

/**
 * Human-in-the-Loop approval gate via FLUE `useDelivery` + `terminate: true`.
 *
 * Used for:
 * 1. Destructive target CMS draft deletions (`delete_target_draft`)
 * 2. Low-confidence or newly proposed taxonomy terms (`request_taxonomy_approval`)
 *
 * The model turn terminates immediately when an approval is requested, so the
 * LLM can never self-approve. Only an authenticated server signal resumes it.
 */
export function useApprovalGate(options: {
  projectId: string | undefined;
  planVerified: boolean;
  writeApprovalData: (record: PendingApprovalRecord) => void;
}): {
  pendingApprovals: Record<string, PendingApprovalRecord>;
} {
  const [approvals, setApprovals] = usePersistentState<Record<string, PendingApprovalRecord>>(
    "human-approvals",
    {},
  );
  const delivery = useDelivery();

  useAgentStart(async ({ append }) => {
    if (delivery.kind !== "signal" || delivery.type !== "human-approval") {
      return;
    }
    const approvalId = delivery.attributes?.approvalId ?? "";
    const decision = delivery.attributes?.decision ?? "";
    const approver = delivery.attributes?.approver ?? "operator";
    const pending = approvals[approvalId];
    if (!pending || pending.status !== "pending") return;

    if (decision === "deny") {
      const updated: PendingApprovalRecord = {
        ...pending,
        status: "denied",
        decidedBy: approver,
        decidedAt: new Date().toISOString(),
      };
      setApprovals((prev) => ({ ...prev, [approvalId]: updated }));
      options.writeApprovalData(updated);
      append({
        kind: "signal",
        type: "human-approval-settled",
        body: JSON.stringify({
          approvalId,
          kind: pending.kind,
          approved: false,
          message: `Operator (${approver}) denied ${pending.kind}. Do not retry.`,
        }),
      });
      return;
    }

    if (decision === "approve") {
      let result: Record<string, unknown> = { approved: true };
      if (pending.kind === "delete_target_draft") {
        const runtime = getProjectRuntime(options.projectId);
        if (!runtime) {
          throw new Error("Project runtime is not bound; cannot execute approved delete.");
        }
        const targetId = String(pending.args.targetId ?? "");
        result = await runtime.targetAdapter.deleteDraft(targetId);
      }

      const updated: PendingApprovalRecord = {
        ...pending,
        status: "approved",
        decidedBy: approver,
        decidedAt: new Date().toISOString(),
        result,
      };
      setApprovals((prev) => ({ ...prev, [approvalId]: updated }));
      options.writeApprovalData(updated);
      append({
        kind: "signal",
        type: "human-approval-settled",
        body: JSON.stringify({
          approvalId,
          kind: pending.kind,
          approved: true,
          result,
        }),
      });
    }
  });

  if (options.planVerified) {
    useTool({
      name: "delete_target_draft",
      description:
        "Delete an unpublished draft in the target CMS. Pauses the turn for human operator approval.",
      input: v.object({
        targetId: v.pipe(v.string(), v.minLength(1)),
        reason: v.optional(v.string()),
      }),
      run: async ({ data, toolCallId }) => {
        const record: PendingApprovalRecord = {
          approvalId: toolCallId,
          kind: "delete_target_draft",
          args: { targetId: data.targetId, reason: data.reason },
          status: "pending",
          createdAt: new Date().toISOString(),
        };
        setApprovals((prev) => ({ ...prev, [record.approvalId]: record }));
        options.writeApprovalData(record);
        return {
          terminate: true,
          output: {
            pending: true,
            approvalId: record.approvalId,
            message: "Turn paused pending operator approval for delete_target_draft.",
          },
        };
      },
    });
  }

  return { pendingApprovals: approvals };
}
