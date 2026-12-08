# 14. Extending sources, targets, and factories

## New source adapter

Implement `SourceAdapter` from `@cms-migrator/core-ir`:

```ts
import type { RawSourceRecord, SourceAdapter } from "@cms-migrator/core-ir";

export class MyCmsSourceAdapter implements SourceAdapter {
  readonly id = "source-mycms";
  readonly kind = "heroku_api"; // or extend the union in core-ir if needed

  async extract(input: Record<string, unknown>): Promise<RawSourceRecord> {
    // return sanitized RawSourceRecord
  }
}
```

Register:

```ts
sourceAdapters: new Map([["source-mycms", new MyCmsSourceAdapter(...)]]),
```

Plans may then use `extract_source_content` with `adapter: "source-mycms"`.

## New target CMS adapter

Implement `TargetCmsAdapter`:

```ts
export class StrapiTargetAdapter implements TargetCmsAdapter {
  readonly cmsType = "strapi";
  async discoverSchema() { /* ... */ }
  async listTaxonomy() { /* ... */ }
  applyTaxonomyRegistry?(registry, { merge } = {}) { /* optional but recommended */ }
  async uploadMedia() { /* ... */ }
  async upsertDraft(doc) {
    // MUST leave content unpublished / draft
  }
  async createRedirect() { /* ... */ }
  async deleteDraft() { /* ... */ }
}
```

Reuse:

- `validateTaxonomyAssignments`
- `validateBlocksAgainstRegistry`
- optional `taxonomyFilePath` via `resolveTaxonomyRegistry`

The headless JSON adapter is the simplest template.

## New reusable component

1. Add an IR block type in `packages/core-ir` if needed  
2. Add Drupal SDC `*.component.yml` under your design system (see `examples/drupal-sdc`)  
3. Ensure `x-migrator.irBlockType` matches  
4. Load with `loadDrupalSdcRegistry(dir)` or extend `createDefaultDrupalComponentRegistry`

## New model provider type

1. Implement `ModelProviderFactory` (`type` + `create`)  
2. Register on `ModelProviderAbstractFactory`  
3. Extend `ModelProviderEntrySchema` in `models/types.ts` if the YAML needs structured fields  
4. Document the `type` in `config/models.yaml` comments  

Builtin pi-ai providers usually need **no** new factory — add `- type: groq` (etc.) once `BuiltinModelProviderFactory` knows the id (defaults already include several).

## New agent tool

1. Add `defineTool` in `createUniversalMigrationTools` (or `createComplexPageTools`)  
2. Append the name to `EXECUTION_TOOL_NAMES` (or plan tools) in `use-migration-plan.ts`  
3. Keep side effects in `step.do` when writes must be replay-safe  
4. Route destructive actions through `useApprovalGate`

## New interpretation skill

1. Add `packages/flue-engine/skills/<name>.md` with YAML frontmatter (`name`, `description`, `modelHint`)  
2. Catalog auto-loads `*.md`; mount happens via `createMigrationSkillDefinitions` → `useSkill`  
3. Prefer a paired tool in `complex-page-tools.ts` that calls `SpecialistInvoker` and falls back to Cheerio  
4. Keep specialists **tool-less** (`harness.prompt` with `tools: []`)

## New Drupal (or other CMS) export skill

1. Add markdown under the **target package** (e.g. `packages/target-drupal/skills/<name>.md`) — keep CMS export rules out of `flue-engine`  
2. Append the name to `DRUPAL_EXPORT_SKILL_NAMES` in `packages/target-drupal/src/skills/catalog.ts`  
3. Document the skill in `drupal-sdc-migration.md` workflow and API docs  
4. Mirror OC pattern: selector → page-kind → media rules → author → validator → draft write tools  
5. For new embed types, extend Canonical IR blocks + `ir-to-drupal` + default SDC registry (see `views_embed`)

## Testing pattern

- Unit-test validators and factories with Vitest  
- Adapter tests: mock HTTP (see `tests/drupal-adapter.test.ts`)  
- Agent e2e: `@earendil-works/pi-ai` faux provider (see `tests/e2e-flue-agent.test.ts`)

## Compatibility promise

- **IR schema** is the long-lived contract — bump `schemaVersion` carefully  
- **Taxonomy machine ids** should be stable forever  
- **Draft-only** writes are a hard invariant for all target adapters  

Back to the [documentation index](./README.md).
