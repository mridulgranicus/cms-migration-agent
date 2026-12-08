---
name: executor
version: "1.0.0"
description: CMS-agnostic migration executor — thread workspace artifacts through complex-page specialists into IR
tags: [migration, executor]
modelHint: general
---

# Migration executor

Execute the verified plan. Speak to the user in plain language.

## Threading

- After `extract_source_content`, use `/workspace/source/raw.json` HTML for discovery/normalize.
- Write interpretation artifacts under `/workspace/interpretation/`.
- `map_html_to_ir_blocks` → `/workspace/ir/blocks.json` (reusable components only).
- Taxonomy remains optional; if no manifest, continue with AI default context.
- `validate_canonical_ir` → `/workspace/ir/document.json` → `upsert_target_draft`.

## Errors

- Do not flatten accordions in recovery — re-run anatomy/normalize once with the same source file.
- Do not retry denied destructive actions.
- On specialist JSON parse failure, retry the same specialist once; then fall back to deterministic heuristics.
