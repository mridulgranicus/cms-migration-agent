---
name: drupal-sdc-migration
version: "1.1.0"
description: Orchestrate Drupal draft export via content-type selection, page-kind skills, SDC/Paragraph IR authoring, validation, and unpublished upsert
tags: [drupal, export, sdc, migration]
modelHint: general
---

# Drupal SDC / Paragraphs migration (export)

Use this skill when the target CMS is **Drupal 10/11** and the goal is an **unpublished draft** built from Canonical IR + reusable components.

Interpretation skills (`page-region-discovery`, `semantic-html-normalizer`, …) stay CMS-agnostic. This skill owns **Drupal export orchestration**.

## Non-negotiables

1. **Reusable components only** — Paragraphs / SDC from the project component registry. No proprietary builders, Sigma layouts, or unstructured body-only primary structure.
2. **Layout Builder sources** are flattened into IR blocks (`drupal-layout-paragraphs`) — do not ship LB UUID trees as IR.
3. **Taxonomy is optional** — with a manifest/registry, classify controlled terms; without, do not block (AI default context).
4. **Draft-only writes** — `upsert_target_draft` must leave nodes unpublished; deletes need human approval.
5. **Media / files / Views** follow `drupal-media-files-views` (`<drupal-media>`, `media[]`, `views_embed`).

## Page-kind skills (activate the matching one)

| Page kind | Skill | Typical content types |
|---|---|---|
| Article / blog / news | `drupal-article-blog` | `article`, `blog`, `news` |
| Simple informational / institutional | `drupal-informational-page` | `page`, `basic_page` |
| Layout Builder or dense Paragraphs source | `drupal-layout-paragraphs` | any structured page |
| Shared embeds | `drupal-media-files-views` | all kinds |

## Workflow

1. `discover_target_schema` — content types, component registry, taxonomy snapshot.
2. Complex pages (when needed): `discover_page_regions` → `normalize_main_html` → optional accordion/tables/links → `map_html_to_ir_blocks`.
3. Activate **`drupal-content-type-selector`** → choose `meta.contentType`.
4. If type is null/unmatched → **`drupal-unknown-content-type`** + `resolve_unknown_content_type` (fallback / propose / hold); record `content_type_unknown_resolved`.
5. Activate the **page-kind** skill from the table above + **`drupal-media-files-views`** whenever images, files, or Views appear.
6. Activate **`drupal-sdc-author`** to produce IR `meta` + `blocks` (+ taxonomy/media/redirects) against the registry.
7. Activate **`drupal-ir-validator`** (and/or `map_reusable_components` + `validate_canonical_ir`). On failure, re-author with feedback.
8. `upsert_target_draft` from `/workspace/ir/document.json` (durable). Optional `create_target_redirect`.
9. Never auto-publish. Never retry a denied delete. For bulk, claim via `claim_next_batch_item` and finish with `update_batch_item`.

## Tool ↔ skill map

| Skill | Companion tools / artifacts |
|---|---|
| `drupal-content-type-selector` | `discover_target_schema` |
| `drupal-unknown-content-type` | `resolve_unknown_content_type` |
| `drupal-article-blog` / `drupal-informational-page` / `drupal-layout-paragraphs` | authoring rules |
| `drupal-media-files-views` | `media[]`, `media_embed`, `views_embed`, `<drupal-media>` |
| `drupal-sdc-author` | `map_html_to_ir_blocks`, `map_reusable_components` |
| `drupal-ir-validator` | `validate_canonical_ir` |
| (write) | `upsert_target_draft`, `create_target_redirect` |
| (bulk) | `claim_next_batch_item`, `update_batch_item` |

## Artifact paths

| Path | Role |
|---|---|
| `/workspace/source/raw.json` | Extracted source |
| `/workspace/interpretation/*` | Complex-page intermediates |
| `/workspace/ir/blocks.json` | Reusable IR blocks |
| `/workspace/ir/taxonomy.json` | Taxonomy assignments |
| `/workspace/ir/document.json` | Validated CanonicalDocument for upsert |

## Failure recovery

- Schema / registry errors → fix blocks to approved `irBlockType` + required props; do not invent components.
- Missing View machine name → `views_embed.fallbackHtml` + warning; do not invent Views config.
- Taxonomy review → human approval when confidence is low under a controlled registry.
- Validator / tool errors → pass feedback into `drupal-sdc-author` once; then re-validate.
