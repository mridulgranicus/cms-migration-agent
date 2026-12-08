# 3. Migration flow

## End-to-end sequence

```mermaid
sequenceDiagram
  participant Op as Operator
  participant API as Hono API
  participant Agent as UniversalMigrationAgent
  participant Src as SourceAdapter
  participant Tax as Taxonomy
  participant CMS as TargetCmsAdapter

  Op->>API: POST conversation (projectId)
  API->>Agent: user message
  Agent->>Agent: create_or_update_plan
  Agent->>Agent: verify_plan
  Note over Agent: Execution tools mount only if ok

  Agent->>Src: extract_source_content
  Src-->>Agent: /workspace/source/raw.json

  opt Complex / house-styled pages
    Agent->>Agent: discover_page_regions
    Agent->>Agent: normalize_main_html
    opt Accordions / tables / weak links
      Agent->>Agent: propose_accordion_anatomy
      Agent->>Agent: classify_decorative_tables
      Agent->>Agent: optimize_link_labels
    end
    Agent->>Agent: map_html_to_ir_blocks
    Note over Agent: Skills + specialists → IR blocks
  end

  opt Controlled taxonomy file / registry present
    Agent->>Tax: load_taxonomy_manifest
    Tax-->>Agent: /workspace/ir/taxonomy-registry.json
  end

  Agent->>Tax: classify_taxonomy
  Note over Tax: With registry: validate controlled terms<br/>Without: AI uses default page context
  Tax-->>Agent: assignments + needsHumanReview?

  alt Controlled mode + low confidence / new terms
    Agent->>API: approval-request (terminate)
    Op->>API: POST /api/approvals/:id
    API->>Agent: human-approval signal
  end

  Agent->>Agent: map_reusable_components
  Note over Agent: Drupal: Paragraphs/SDC only — required
  Agent->>Agent: validate_canonical_ir
  Agent->>CMS: upsert_target_draft (step.do)
  CMS-->>Agent: draft targetId (unpublished)

  opt Redirects
    Agent->>CMS: create_target_redirect
  end

  opt Destructive delete
    Agent->>API: request approval
    Op->>API: approve / deny
  end
```

## Phases

### Phase A — Planning (tools limited)

| Tool | Purpose |
|---|---|
| `create_or_update_plan` | Save goal, source URL, steps |
| `verify_plan` | Deterministic checks; unlocks execution on success |
| `patch_plan_steps` / `replan_plan` / `get_plan` | Edit / inspect plan |

Verification enforces:

- Known tools / skills only
- Source URL host matches project `rootDomain`
- One locked source URL per conversation
- Destructive tools flagged as risks

### Phase B — Execution (after verify)

| Tool | Workspace artifact |
|---|---|
| `discover_target_schema` | Content types, component registry, taxonomy |
| `extract_source_content` | `/workspace/source/raw.json` |
| `discover_page_regions` | `/workspace/interpretation/discovery.json` + scoped HTML |
| `normalize_main_html` | `/workspace/interpretation/body.html` |
| `propose_accordion_anatomy` | `/workspace/interpretation/accordion.json` |
| `classify_decorative_tables` | `/workspace/interpretation/tables.json` |
| `optimize_link_labels` | Patches body HTML + `/workspace/interpretation/link-edits.json` |
| `map_html_to_ir_blocks` | `/workspace/ir/blocks.json` (reusable IR blocks) |
| `load_taxonomy_manifest` | **Optional.** Loads YAML/JSON if present; otherwise continues with empty/default registry |
| `classify_taxonomy` | Controlled terms when registry exists; else AI default-context proposals → `/workspace/ir/taxonomy.json` |
| `map_reusable_components` | **Required** — IR blocks validated against SDC/Paragraph registry → `/workspace/ir/blocks.json` |
| `validate_canonical_ir` | `/workspace/ir/document.json` |
| `upsert_target_draft` | Draft CMS entity (durable `step.do`) |
| `create_target_redirect` | Redirect entity |

### Complex-page interpretation (skills)

OC-inspired specialists are mounted as FLUE skills (`packages/flue-engine/skills/*.md`) and invoked tool-lessly via `harness.prompt`. Tools fall back to Cheerio heuristics when the specialist is unavailable.

| Skill | Paired tool |
|---|---|
| `page-region-discovery` | `discover_page_regions` |
| `semantic-html-normalizer` | `normalize_main_html` |
| `accordion-anatomy` | `propose_accordion_anatomy` |
| `table-classifier` | `classify_decorative_tables` |
| `link-optimizer` | `optimize_link_labels` |
| `planner` / `executor` | Plan / execute phases |

### Drupal export skills (separate package)

Target-specific export rules live in `packages/target-drupal/skills/`:

| Skill | Role |
|---|---|
| `drupal-content-type-selector` | Choose Drupal node type + page kind |
| `drupal-article-blog` | Standard Article / Blog / News |
| `drupal-informational-page` | Simple informational / institutional pages |
| `drupal-layout-paragraphs` | Layout Builder / nested Paragraphs → IR |
| `drupal-media-files-views` | Shared `<drupal-media>`, files, Views |
| `drupal-sdc-author` | Author IR for SDC/Paragraphs |
| `drupal-ir-validator` | Pre-flight IR validation |
| `drupal-sdc-migration` | End-to-end Drupal draft export playbook |

Use after interpretation / taxonomy; then `validate_canonical_ir` → `upsert_target_draft`.

### Phase C — Human-in-the-loop

| Kind | Trigger | Resume |
|---|---|---|
| `taxonomy_review` | Confidence below threshold or `proposedNewTerms` | `POST /api/approvals/:conversationId` |
| `delete_target_draft` | Model requests delete | Same; deny = never retry |

The model turn **terminates** when approval is requested — the LLM cannot self-approve.

## IR transformation pipeline

```mermaid
flowchart LR
  Raw[RawSourceRecord] --> Classify[Taxonomy classification]
  Raw --> Map[Component mapping]
  Classify --> Doc[CanonicalDocument]
  Map --> Doc
  Doc --> Validate[Validators]
  Validate --> Compile[Target adapter compile]
  Compile --> Draft[Unpublished draft]
```

1. **Extract** → sanitized HTML, tags, media URLs, links  
2. **Classify (optional control)** → controlled vocabularies from file/live CMS **or** AI judgment from default page context  
3. **Map (required for Drupal)** → IR block types bound **only** to reusable SDC / Paragraphs  
4. **Validate** → Valibot schemas + component registry checks (+ taxonomy checks when a registry is loaded)  
5. **Compile** → Drupal JSON:API Paragraph payloads or headless JSON  
6. **Persist** → draft + IR row + media dedupe index  

## Typical plan template

```text
1. extract_source_content
2. load_taxonomy_manifest      (optional — skip if no taxonomy file)
3. classify_taxonomy           (controlled or AI default-context)
4. map_reusable_components     (required — Drupal SDC/Paragraphs)
5. validate_canonical_ir
6. upsert_target_draft
7. create_target_redirect      (optional)
```

## Safety invariants (always on)

1. No execution tools before successful `verify_plan`
2. No auto-publish (`status: false`, `moderation_state: draft` on Drupal)
3. No CMS delete without human approval
4. **Drupal content must be reusable components** (Paragraphs/SDC) — never proprietary layouts
5. When a controlled taxonomy **is** loaded: unknowns / low confidence → review, not silent invent
6. When taxonomy is **omitted**: migration still proceeds using AI + default context
7. Scrapes cannot hit private / link-local / IMDS addresses

Next: [Local installation](./04-installation-local.md).
