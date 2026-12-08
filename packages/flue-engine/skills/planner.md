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
2. `discover_page_regions` — main content hierarchy + feature flags
3. `normalize_main_html` — semantic HTML (preserve expandables; unwrap carousels to images)
4. Optional: `propose_accordion_anatomy` when house-style expandables remain
5. Optional: `classify_decorative_tables` when tables detected
6. Optional: `optimize_link_labels` for weak anchors
7. `map_html_to_ir_blocks` — reusable components (Drupal SDC/Paragraphs)
8. Optional taxonomy: `load_taxonomy_manifest` → `classify_taxonomy`
9. `validate_canonical_ir`
10. `upsert_target_draft`
11. Optional `create_target_redirect`

Drop optional steps via `replan_plan` when discovery shows no accordions/tables/etc.

Never invent proprietary layout markup. Drupal targets must use reusable component blocks.
