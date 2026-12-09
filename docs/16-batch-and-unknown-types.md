# 16. Batch migration & unknown content types

Scaffold for **bulk page export** and **unmatched CMS content types**. Single-page flow still works; batches fan out one claimed item per worker/conversation.

## Batch lifecycle

```mermaid
flowchart LR
  Create[create_migration_batch] --> Add[add_batch_items]
  Add --> Start[start_migration_batch]
  Start --> Claim[claim_next_batch_item]
  Claim --> Migrate[single-page migrate + decision trail]
  Migrate --> Update[update_batch_item]
  Update --> Claim
```

| Tool | Role |
|---|---|
| `create_migration_batch` | Parent batch + unknown-type policy |
| `add_batch_items` | URLs array or newline/CSV intake text/file |
| `start_migration_batch` | Mark running |
| `claim_next_batch_item` | Worker takes next pending item |
| `update_batch_item` | succeeded / failed / needs_review |
| `list_migration_batches` / `get_migration_batch` | Progress |

Intake line formats:

```
https://legacy.example.org/a
https://legacy.example.org/b,Title B,/services
https://legacy.example.org/c	Title C	/dept	rec-123
```

## HTTP (scaffold)

| Method | Path |
|---|---|
| `GET` | `/api/projects/:projectId/batches` |
| `POST` | `/api/projects/:projectId/batches` `{ name, intakeText?, items?, unknownContentTypePolicy? }` |
| `GET` | `/api/batches/:batchId` |
| `POST` | `/api/batches/:batchId/claim` |

Postgres: [`003_migration_batches.sql`](../apps/server/src/sql/003_migration_batches.sql). Default store is in-memory (swap later for RDS + SQS workers).

## Unknown content types

When selector cannot match a schema type:

| Policy | Behavior |
|---|---|
| `fallback_general` | Use `page` / `basic_page` / …; warn; continue |
| `propose_new` | Propose machine name for CMS provisioning; interim general type; **human review** |
| `hold_for_review` | No upsert; batch item `needs_review` |

Tool: `resolve_unknown_content_type` → `/workspace/ir/content-type-resolution.json`  
Skill: `drupal-unknown-content-type`  
Decision kind: `content_type_unknown_resolved`

**Never** write a draft using a content type id that is not in `discover_target_schema`.

## Not in this scaffold (next)

- SQS / Step Functions fan-out
- Excel CRW workbook parser
- Cross-page link backfill at batch completion
- Postgres-backed `BatchStore` implementation
