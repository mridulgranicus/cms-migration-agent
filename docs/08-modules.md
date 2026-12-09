# 8. Module-level details

npm workspaces under `packages/*` and `apps/*`.

```mermaid
flowchart TB
  Server["apps/server<br/>@cms-migrator/server"]
  Engine["packages/flue-engine<br/>@cms-migrator/flue-engine"]
  Core["packages/core-ir<br/>@cms-migrator/core-ir"]
  SW["source-web"]
  SH["source-heroku"]
  TD["target-drupal"]
  TH["target-headless-json"]

  Server --> Engine
  Engine --> Core
  Engine --> SW & SH & TD & TH
  SW --> Core
  SH --> Core
  TD --> Core
  TH --> Core
```

## `@cms-migrator/core-ir`

**Responsibility:** Domain contracts and validators shared by every adapter and the agent.

| Area | Files | Notes |
|---|---|---|
| Blocks | `blocks.ts` | IR block types (`hero`, `rich_text`, …) |
| Document | `document.ts` | `CanonicalDocument` Valibot schema |
| Taxonomy | `taxonomy.ts`, `taxonomy-io.ts` | Registry, assignments, merge, YAML/JSON load |
| Components | `component-registry.ts` | Allowed reusable components + prop checks |
| Adapters | `adapters.ts` | `SourceAdapter`, `TargetCmsAdapter`, `RawSourceRecord` |
| Plan | `plan.ts` | `MigrationPlanDocument`, `verifyMigrationPlan`, host allowlist |

Key exports: `parseCanonicalDocument`, `validateTaxonomyAssignments`, `validateBlocksAgainstRegistry`, `loadTaxonomyRegistryFromFile`, `mergeTaxonomyRegistries`, `verifyMigrationPlan`.

## `@cms-migrator/source-web`

**Responsibility:** Fetch public HTML safely and sanitize into `RawSourceRecord`.

| Module | Role |
|---|---|
| `safe-fetch.ts` | DNS resolve + pin; block private/IMDS/ULA; validate redirects; optional exact/www host policy |
| `web-source-adapter.ts` | Cheerio extract title/body/links/media; strip scripts |

## `@cms-migrator/source-heroku`

**Responsibility:** Lossless extract from Heroku Postgres or authenticated API.

Produces the same `RawSourceRecord` shape (tags, media URLs, timestamps preserved).

## `@cms-migrator/target-drupal`

**Responsibility:** Compile IR → Drupal 10/11 via JSON:API + Simple OAuth, plus **Drupal export skills**.

### Reusable components are required

Drupal is **not** a freeform HTML dump target. Every migrated page must be expressed as **reusable Paragraphs / Single Directory Components (SDC)** from the project's `ComponentRegistry`:

- Load design-system YAMLs with `loadDrupalSdcRegistry(dir)` or use `createDefaultDrupalComponentRegistry()`
- Agent tool `map_reusable_components` validates IR blocks against that registry
- `ir-to-drupal.ts` compiles blocks → Paragraph entities referenced by a draft Node
- **Do not** map content into proprietary page builders, Sigma layouts, or a single unstructured `body` field as the primary structure

Taxonomy on Drupal remains **optional** (file / live vocab / AI default context) — components are not.

### Export skills (OC author/validator equivalents)

Lived under `packages/target-drupal/skills/` (not `flue-engine`) so generic interpretation stays CMS-agnostic:

| Skill | Role |
|---|---|
| `drupal-content-type-selector` | Pick node type + `pageKind` from schema |
| `drupal-article-blog` | Standard Article / Blog / News nodes |
| `drupal-informational-page` | Simple institutional / informational pages |
| `drupal-layout-paragraphs` | Layout Builder → flatten to Paragraphs/SDC |
| `drupal-media-files-views` | Shared `<drupal-media>`, files, Views rules |
| `drupal-unknown-content-type` | Unmatched types: fallback / propose / hold |
| `drupal-sdc-author` | Author IR meta + SDC/Paragraph blocks |
| `drupal-ir-validator` | Pre-flight IR checks + hints for author |
| `drupal-sdc-migration` | Export orchestration playbook |

Mounted via flue-engine’s merged skill catalog (`useSkill`).

| Module | Role |
|---|---|
| `drupal-adapter.ts` | `TargetCmsAdapter`; optional `taxonomyFilePath`; live term UUID sync; draft upsert |
| `ir-to-drupal.ts` | **Reusable** Paragraph payloads + optional taxonomy relationships + unpublished node |
| `sdc-registry.ts` | Load `*.component.yml` → `ComponentRegistry` |
| `oauth-client.ts` | Client-credentials token + JSON:API / binary upload |
| `media-rules.ts` | `<drupal-media>` helpers + legacy embed classification |
| `skills/*` + `src/skills/catalog.ts` | Drupal export skill pack |

Safety: `status: false`, `moderation_state: "draft"`.

## `@cms-migrator/target-headless-json`

**Responsibility:** In-memory / portable JSON drafts for headless pipelines and tests.

Supports the same optional taxonomy file + `applyTaxonomyRegistry` as Drupal.

## `@cms-migrator/flue-engine`

**Responsibility:** Agent runtime glue — config, factories, tools, hooks, registry, crypto.

| Area | Path | Notes |
|---|---|---|
| Agent | `agents/universal-migration.ts` | `"use agent"`; mounts skills always, tools after plan verify |
| Tools | `tools/migration-tools.ts` | Extract, taxonomy, IR, upsert, redirect |
| Complex pages | `tools/complex-page-tools.ts` | Region discovery, HTML normalize, accordion/table/link, IR map |
| Interpretation | `interpretation/*` | Cheerio heuristics (specialist fallback) |
| Skills | `skills/*.md` + `src/skills/catalog.ts` | FLUE `useSkill` pack (CMS-agnostic OC ports) |
| Specialists | `specialists/invoke.ts` | Tool-less `harness.prompt` runner |
| Plan hook | `hooks/use-migration-plan.ts` | Plan CRUD + verification gate |
| Approval | `hooks/use-approval-gate.ts` | `useDelivery` + terminate for HITL |
| Models | `models/*` | File load + Abstract Factory + `setProvider` |
| Registry | `registry.ts` | `projectId` → adapters |
| Config | `config.ts` | Fail-closed `loadAppConfig` |
| Vault | `security/secret-vault.ts` | AES-256-GCM encrypt/decrypt + redaction |
| Cookies | `security/cookie.ts` | Signed session cookies / roles |

## `@cms-migrator/server`

**Responsibility:** HTTP host.

| Piece | Role |
|---|---|
| `src/app.ts` | Hono: health, approvals, agent router; registers model providers |
| `flue.config.ts` | FLUE project config; builtin providers from models.yaml |
| `src/db.ts` | Persistence entry for FLUE |
| `src/sql/001_schema.sql` | App tables for projects / IR / media dedupe |
| `Dockerfile` | Node 24 production image |

## Examples & config

| Path | Role |
|---|---|
| `examples/drupal-sdc/components/**` | Sample SDC YAML |
| `examples/drupal-sdc/taxonomy.yaml` | Sample controlled vocabularies |
| `config/models.yaml` | Default AI providers |
| `config/models.local.example.yaml` | Local Ollama profile template |
| `infra/aws/README.md` | Short AWS hosting notes |

Next: [Taxonomy](./09-taxonomy.md).
