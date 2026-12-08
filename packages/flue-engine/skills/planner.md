---
name: planner
version: "1.0.0"
description: CMS-agnostic migration planner — complex page interpretation then IR/SDC mapping
tags: [migration, planner]
modelHint: general
---

# Migration planner

Create a verified plan before any execution tools run.

## Preferred step order for complex pages

1. `extract_source_content`
2. `begin_decision_trail` — open audit trail for revisit/recreate
3. `discover_page_regions` — main content hierarchy + feature flags
4. `normalize_main_html` — semantic HTML (preserve expandables; unwrap carousels to images)
5. Optional: `propose_accordion_anatomy` when house-style expandables remain
6. Optional: `classify_decorative_tables` when tables detected
7. Optional: `optimize_link_labels` for weak anchors
8. `map_html_to_ir_blocks` — reusable components (Drupal SDC/Paragraphs)
9. Optional taxonomy: `load_taxonomy_manifest` → `classify_taxonomy`
10. `record_migration_decision` after content-type / page-kind / blocks / taxonomy choices
11. `validate_canonical_ir` (pass `trailId` / stamp provenance)
12. `upsert_target_draft` (auto-seals trail when linked)
13. Optional `create_target_redirect`
14. Later: `prepare_recreate_from_trail` (`reuse_ir` | `redecide`)

Drop optional steps via `replan_plan` when discovery shows no accordions/tables/etc.

Never invent proprietary layout markup. Drupal targets must use reusable component blocks.
