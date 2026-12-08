# 1. Overview

## What this tool is

The **CMS Migration Agent** is a CMS-agnostic content migration framework. It extracts pages from a legacy source (Heroku Postgres/API or public HTML), converts them into a portable **Canonical Intermediate Representation (IR)**, optionally classifies **controlled taxonomy**, maps content into **reusable components**, and writes **unpublished drafts** into a target CMS (Drupal 10/11 today, headless JSON / other CMS tomorrow).

An AI agent (FLUE `UniversalMigrationAgent`) plans and executes the work with human approval gates for destructive actions and low-confidence taxonomy.

**Two non-negotiables for operators:**

1. **Taxonomy is optional.** If you supply `taxonomy.yaml` (or a live CMS vocabulary registry), the agent classifies against that controlled set. If you do **not**, the agent still migrates — it uses its **own intelligence with default context** (title, HTML, source tags, page structure) instead of a fixed vocabulary.
2. **Drupal targets must use reusable components.** Content is mapped to **Paragraphs + Single Directory Components (SDC)** from the component registry — never proprietary page builders, Sigma layouts, or one-off HTML blobs baked into the node body.

## Problems it solves

| Problem | Approach |
|---|---|
| Scraping into proprietary page builders locks you in | **Drupal = reusable SDC/Paragraphs only** — no Sigma / proprietary layout blobs |
| Tags differ per CMS | Optional controlled taxonomy (stable machine IDs); without a manifest, AI proposes tags from page context |
| Accidental publish / delete | Draft-only writes; human approval for deletes and weak taxonomy |
| Re-scraping when swapping frontends | Store IR in Postgres; replay into Drupal or another headless CMS later |
| SSRF when scraping | Hardened `safeFetch` with DNS pinning and reserved-IP blocklists |
| Hardcoded model vendors | File-based `config/models.yaml` + Abstract Factory (Bedrock, Claude, OpenAI, local) |
| Complex / house-styled HTML | Skill specialists + interpretation tools (regions, accordions, tables, links → IR blocks) |

## Core concepts

### Canonical IR (`CanonicalDocument`)

A validated JSON document containing:

- **meta** — title, slug, locale, source URL, content type
- **taxonomy** — optional vocabulary/term assignments with confidence (empty / AI-proposed when no manifest)
- **blocks** — **required** reusable component instances (`hero`, `rich_text`, `accordion_group`, …) — especially for Drupal
- **media** — asset references (SHA-256 dedupe on target)
- **redirects** — legacy → new path mappings

### Source adapters

| Adapter | Package | When to use |
|---|---|---|
| Heroku | `@cms-migrator/source-heroku` | Direct Postgres/API export — lossless IDs, tags, media URLs |
| Web scrape | `@cms-migrator/source-web` | HTML is the only source of truth |

Both emit the same `RawSourceRecord`.

### Target adapters

| Adapter | Package | Output |
|---|---|---|
| Drupal 10/11 | `@cms-migrator/target-drupal` | JSON:API **reusable Paragraphs/SDC** + optional Taxonomy + Media + draft Node + Redirect |
| Headless JSON | `@cms-migrator/target-headless-json` | Portable JSON drafts (template for Strapi/Directus/Contentful/Sanity) |

### FLUE agent lifecycle

1. **Plan** — create steps with `create_or_update_plan`
2. **Verify** — deterministic `verify_plan` unlocks execution tools
3. **Execute** — extract → *(optional)* load taxonomy → classify → **map reusable components** → validate IR → upsert draft
4. **Approve** — humans settle deletes / taxonomy review via HTTP signal

## What “done” looks like

For each migrated page you get:

1. A draft entity in the target CMS (`moderation_state: draft`, unpublished)
2. A stored IR document (for audit and future re-compile)
3. A decision trail (why type/blocks/taxonomy were chosen) for revisit / recreate
3. **Reusable component blocks** (Drupal: Paragraphs / SDC — required)
4. Taxonomy bindings **when a controlled registry was provided**; otherwise AI-derived / proposed tags from default context
5. Optional redirects and deduplicated media in S3 / CMS Media

Nothing is auto-published. Promotion remains a human/CMS workflow outside the agent.
