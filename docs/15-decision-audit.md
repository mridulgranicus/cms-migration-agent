# 15. Decision audit & recreate

Append-only **decision trails** capture why a migration chose a content type, page kind, taxonomy, blocks, and specialist outputs — then seal the final Canonical IR so you can **revisit** or **recreate** later without re-scraping.

## Lifecycle

```mermaid
sequenceDiagram
  participant Agent
  participant Audit as DecisionAuditStore
  participant WS as Workspace
  participant CMS as Target CMS

  Agent->>Audit: begin_decision_trail(sourceUrl)
  Agent->>Audit: record_migration_decision (type/kind/blocks/…)
  Agent->>WS: validate_canonical_ir (stamps provenance.decisionTrailId)
  Agent->>CMS: upsert_target_draft
  Audit-->>Audit: draft_upserted + seal (IR snapshot)
  Note over Agent,Audit: Later
  Agent->>Audit: prepare_recreate_from_trail(reuse_ir|redecide)
  Agent->>CMS: upsert_target_draft (reuse) or re-author (redecide)
```

## Tools

| Tool | Purpose |
|---|---|
| `begin_decision_trail` | Open trail; write `/workspace/audit/trail.json` |
| `record_migration_decision` | Append a typed decision + optional payload |
| `get_decision_trail` / `list_decision_trails` | Inspect history |
| `seal_decision_trail` | Attach sealed IR (+ optional target entity id) |
| `prepare_recreate_from_trail` | `reuse_ir` restores IR; `redecide` opens a linked new trail + journal |

`validate_canonical_ir` and `upsert_target_draft` auto-record when `trailId` / `provenance.decisionTrailId` is present. Upsert seals by default (`sealTrail: false` to keep open).

## Recreate modes

| Mode | Behavior |
|---|---|
| `reuse_ir` | Restore `sealedDocument` → `/workspace/ir/document.json`; call `upsert_target_draft` |
| `redecide` | Write journal markdown; open new trail with `recreateOfTrailId`; re-run selector/author |

## Persistence

- **In-process default:** `InMemoryDecisionAuditStore` (local/dev/tests)
- **Postgres:** apply [`002_decision_audit.sql`](../apps/server/src/sql/002_decision_audit.sql); swap store via `registerProjectRuntime({ decisionAuditStore })`
- **HTTP:** `GET /api/projects/:projectId/decision-trails`, `GET /api/decision-trails/:trailId`

## What to record

Prefer recording after each material choice:

- `content_type_selected` / `page_kind_selected`
- `layout_strategy_selected` (flatten LB → paragraphs)
- `taxonomy_classified`
- `blocks_mapped` / `media_mapped`
- `specialist_result` (skill name + compact payload)

Do not put secrets in payloads.
