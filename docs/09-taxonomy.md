# 9. Taxonomy (Drupal or any CMS)

## Taxonomy is optional

A controlled taxonomy manifest (`taxonomy.yaml` / `taxonomy.json`) is **optional**.

| Situation | What happens |
|---|---|
| **Manifest provided** (file, inline registry, or live CMS vocabularies) | Agent loads it via `load_taxonomy_manifest` / adapter `listTaxonomy()`, classifies against controlled terms, validates confidence, and may pause for human review |
| **No manifest / empty registry** | Agent **does not block**. It uses its **own model intelligence** with **default migration context** (page title, HTML, `rawTags`, links, component intent) to propose sensible topic/audience-style labels in the IR. Prefer `proposedNewTerms` + human review when you later adopt a controlled vocabulary |

You can add a taxonomy file later mid-program without re-scraping: re-run classification against the new registry and re-upsert drafts.

When a file **is** present, taxonomy is **CMS-agnostic**. The same YAML/JSON drives Drupal vocabularies **and** other CMS targets. Stable machine IDs live in the IR; CMS-native IDs are attached later as `externalId`.

## Manifest shape (when you opt in)

```yaml
version: 1
vocabularies:
  - id: topic                 # stable machine name (Drupal vocab machine name when targeting Drupal)
    label: Topic
    required: true
    multiSelect: true
    allowNewTerms: false
    terms:
      - id: parks-recreation
        label: Parks & Recreation
        synonyms: [parks, trails, playgrounds]
        description: "Parks, trails, and recreation programs"
        # externalId filled at sync — do not hand-author Drupal UUIDs here
```

| Field | Meaning |
|---|---|
| `vocabulary.id` / `term.id` | Stable IR keys — never CMS integer tids |
| `required` | Must be assigned before draft validation succeeds (**only when this vocab is in the loaded registry**) |
| `multiSelect` | One vs many terms |
| `allowNewTerms` | Permit `proposedNewTerms` (always needs human review) |
| `synonyms` | Help matching `rawTags` / HTML cues |
| `externalId` | Drupal term UUID, Strapi id, Contentful `sys.id`, Sanity `_id`, … |

Sample file: [`examples/drupal-sdc/taxonomy.yaml`](../examples/drupal-sdc/taxonomy.yaml).

## How it enters a migration

```mermaid
flowchart LR
  Opt{Taxonomy file<br/>or registry?}
  Opt -->|yes| File[taxonomy.yaml]
  Opt -->|no| AI[AI default context<br/>title · HTML · rawTags]
  File --> Resolve[resolveTaxonomyRegistry]
  Inline[inline taxonomyRegistry] --> Resolve
  Resolve --> Adapter[Target adapter registry]
  Live[Drupal JSON:API terms] -->|enrich externalId| Adapter
  Agent[load_taxonomy_manifest] --> Adapter
  AI --> IR[IR taxonomy fields<br/>best-effort / proposed]
  Adapter --> Classify[classify_taxonomy]
```

1. **Construct-time (optional)** — `taxonomyFilePath` and/or `taxonomyRegistry` on the adapter  
2. **Runtime (optional)** — agent tool `load_taxonomy_manifest` (project path, explicit path, or `/workspace/taxonomy.*`). If nothing is found, the tool returns `optional: true` and migration continues  
3. **Live sync (Drupal, when vocabularies exist)** — `listTaxonomy()` matches labels/ids to term UUIDs  
4. **AI fallback** — with an empty registry, classification relies on model judgment + default page context rather than a controlled dictionary  

Merge rule when a file **is** used: **file is the controlled base**; overlays add flags, synonyms, and `externalId`s.

## Classification & review (controlled mode)

When a non-empty registry is loaded, `classify_taxonomy` / `validateTaxonomyAssignments`:

- Reject unknown vocabularies/terms (unless proposed and allowed)
- Enforce `required` / `multiSelect`
- Flag confidence below threshold (default `0.75`) for HITL
- Flag `proposedNewTerms` without `reviewedBy` for HITL

With **no** controlled registry, skip hard validation against vocabularies; treat tags as advisory IR metadata until you introduce a manifest.

## Recommended structure for FLUE agents (when opting in)

| Vocabulary | Required | New terms | Purpose |
|---|---|---|---|
| `topic` | yes | no | Primary subject |
| `audience` | yes | no | Who it is for |
| `department` | optional | no | Org ownership |
| `content_category` | optional | yes | Format / intent (guide, policy, news) |

Keep each vocabulary small (~10–40 terms), shallow hierarchy (≤2 levels), rich `synonyms`.

## Drupal field mapping

By default, IR vocabulary `topic` maps to Drupal field `field_topic` unless overridden:

```ts
new DrupalTargetAdapter({
  // taxonomyFilePath is optional — omit to rely on AI default context
  taxonomyFilePath: "config/taxonomy.yaml",
  fieldMapping: {
    taxonomyFieldMap: { topic: "field_topic", audience: "field_audience" },
  },
  // ...
});
```

Next: [Model providers](./10-model-providers.md).
