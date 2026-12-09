# 12. HTTP API & agent tools

## HTTP endpoints

Base app: `createMigrationHonoApp()` in `apps/server/src/app.ts`.

### `GET /health`

Liveness for ALB / Docker HEALTHCHECK.

```json
{ "ok": true }
```

### Agent router — `/api/agents/migration`

FLUE `createAgentRouter(UniversalMigrationAgent)`. Use `@flue/sdk` `createFlueClient`:

```ts
import { createFlueClient } from "@flue/sdk";

const client = createFlueClient({
  url: "http://127.0.0.1:3000/api/agents/migration/conv-123",
});

const admission = await client.send({
  message: { kind: "user", body: "Migrate https://legacy.example.org/parks" },
  initialData: {
    projectId: "city-parks",
    conversationId: "conv-123",
  },
});
const reply = await client.read(admission);
```

`UniversalMigrationInitialData`:

| Field | Purpose |
|---|---|
| `projectId` | Selects `registerProjectRuntime` binding |
| `conversationId` | Optional correlation |
| `ownerPrincipalId` | Optional operator subject |
| `clientTools` | Extra client tool names for plan verification |

### `GET /api/projects/:projectId/decision-trails`

List migration decision trails (optional `?sourceUrl=` / `?limit=`).

### `GET /api/decision-trails/:trailId`

Fetch one trail (full journal + sealed IR when present).

### Batch endpoints (scaffold)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/projects/:projectId/batches` | List batches |
| `POST` | `/api/projects/:projectId/batches` | Create + optional intake |
| `GET` | `/api/batches/:batchId` | Batch detail |
| `POST` | `/api/batches/:batchId/claim` | Claim next item |

See [Batch & unknown types](./16-batch-and-unknown-types.md).

### `POST /api/approvals/:conversationId`

Resume a terminated HITL turn.

```json
{
  "approvalId": "uuid-from-approval-request",
  "decision": "approve",
  "approver": "alice@example.org"
}
```

Responses:

- `202` `{ ok: true, submissionId }`
- `400` missing/invalid fields

Dispatches FLUE signal `human-approval` to the conversation.

## Planning tools

| Tool | Input (summary) | Output |
|---|---|---|
| `create_or_update_plan` | goal, source_url?, steps[] | draft plan saved |
| `verify_plan` | — | `{ ok, verified, gaps? }` |
| `patch_plan_steps` | dropStepIds?, addSteps? | updated plan |
| `replan_plan` | dropStepIds | re-verify |
| `get_plan` | — | current plan + verified flag |

## Execution tools

| Tool | Notes |
|---|---|
| `discover_target_schema` | CMS types, components, taxonomy |
| `extract_source_content` | `adapter?`, `url?`, `recordId?` → `/workspace/source/raw.json` |
| `discover_page_regions` | Layout hierarchy + feature flags → `/workspace/interpretation/discovery.json` |
| `normalize_main_html` | Semantic body HTML → `/workspace/interpretation/body.html` |
| `propose_accordion_anatomy` | House-style expandables → accordion IR items |
| `classify_decorative_tables` | Decorative vs data tables |
| `optimize_link_labels` | Rewrite weak anchors in place |
| `map_html_to_ir_blocks` | Normalized HTML → reusable IR blocks |
| `load_taxonomy_manifest` | **Optional** — `path?`, `merge?`; if no file, continues (AI default context) |
| `classify_taxonomy` | `assignments[]`, `minConfidence?` — controlled registry or AI best-effort |
| `map_reusable_components` | **Required** — `blocks[]` validated as reusable SDC/Paragraphs |
| `validate_canonical_ir` | full `CanonicalDocument` |
| `upsert_target_draft` | reads IR file; durable `step.do`; seals decision trail when `trailId` present |
| `create_target_redirect` | from/to/statusCode; durable |
| `begin_decision_trail` | Open append-only audit trail for a source URL |
| `record_migration_decision` | Append content-type / taxonomy / blocks / specialist decisions |
| `get_decision_trail` / `list_decision_trails` | Revisit prior decisions |
| `seal_decision_trail` | Persist sealed IR snapshot on the trail |
| `prepare_recreate_from_trail` | `reuse_ir` (restore IR) or `redecide` (new trail + journal) |
| `create_migration_batch` / `add_batch_items` | Bulk parent + URL intake |
| `claim_next_batch_item` / `update_batch_item` | Worker claim + completion |
| `resolve_unknown_content_type` | fallback / propose / hold for unmatched types |
| `delete_target_draft` | **approval-gated** |

## Skills (progressive disclosure)

Mounted via `useSkill` from `packages/flue-engine/skills/*.md`. Specialists run through `harness.prompt` with **no tools**; Cheerio heuristics apply on failure.

| Skill | When to activate |
|---|---|
| `page-region-discovery` | Before normalizing complex pages |
| `semantic-html-normalizer` | After region discovery |
| `accordion-anatomy` | Expandables without native `<details>` |
| `table-classifier` | Layout vs data tables |
| `link-optimizer` | Generic “click here” anchors |
| `planner` / `executor` | Plan authoring / verified execution |
| `drupal-sdc-migration` | Drupal export playbook (target = Drupal) |
| `drupal-content-type-selector` | Choose Drupal node type + page kind |
| `drupal-article-blog` | Article / Blog / News node rules |
| `drupal-informational-page` | Simple institutional page rules |
| `drupal-layout-paragraphs` | Layout Builder / Paragraphs → IR flatten |
| `drupal-media-files-views` | `<drupal-media>`, files, Views embeds |
| `drupal-sdc-author` | Author IR for SDC/Paragraphs |
| `drupal-ir-validator` | Pre-flight IR before upsert |

Drupal export skills live in `packages/target-drupal/skills/` and merge into the agent catalog. IR also supports `views_embed` blocks alongside `media_embed` / `document_list`.

## Workspace files (sandbox)

| Path | Producer |
|---|---|
| `/workspace/source/raw.json` | extract |
| `/workspace/interpretation/discovery.json` | discover_page_regions |
| `/workspace/interpretation/scoped.html` | discover_page_regions |
| `/workspace/interpretation/body.html` | normalize_main_html |
| `/workspace/interpretation/accordion.json` | propose_accordion_anatomy |
| `/workspace/interpretation/tables.json` | classify_decorative_tables |
| `/workspace/interpretation/link-edits.json` | optimize_link_labels |
| `/workspace/ir/taxonomy-registry.json` | load_taxonomy_manifest |
| `/workspace/ir/taxonomy.json` | classify_taxonomy |
| `/workspace/ir/blocks.json` | map_html_to_ir_blocks / map_reusable_components |
| `/workspace/ir/document.json` | validate_canonical_ir |
| `/workspace/audit/trail.json` | decision trail snapshot |
| `/workspace/audit/decision-journal.md` | human-readable journal (recreate) |
| `/workspace/audit/prior-trail.json` | prior trail loaded for recreate |

## CanonicalDocument (sketch)

```json
{
  "schemaVersion": "1.0",
  "documentId": "doc-1",
  "meta": {
    "title": "City Parks",
    "slug": "/parks",
    "contentType": "page",
    "locale": "en",
    "canonicalSourceUrl": "https://legacy.example.org/parks",
    "legacySourceType": "heroku_postgres"
  },
  "taxonomy": [
    { "vocabularyId": "topic", "termIds": ["parks-recreation"], "confidence": 0.96 }
  ],
  "blocks": [
    { "id": "b1", "type": "hero", "props": { "heading": "City Parks" } }
  ],
  "media": [],
  "redirects": [{ "fromPath": "/old-parks", "toPath": "/parks", "statusCode": 301 }]
}
```

Next: [Operations](./13-operations.md).
