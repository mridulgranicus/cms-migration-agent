import { describe, expect, it } from "vitest";

import {
  DRUPAL_EXPORT_SKILL_NAMES,
  buildDrupalMediaTag,
  classifyLegacyEmbed,
  createDefaultDrupalComponentRegistry,
  createDrupalExportSkillDefinitions,
  getDrupalExportSkillCatalog,
  resetDrupalExportSkillCatalogForTests,
} from "@cms-migrator/target-drupal";
import {
  KNOWN_SKILL_NAMES,
  getMigrationSkillCatalog,
  resetMigrationSkillCatalogForTests,
} from "@cms-migrator/flue-engine";

describe("Drupal export skill pack", () => {
  it("loads page-kind and media export skills from packages/target-drupal/skills", () => {
    resetDrupalExportSkillCatalogForTests();
    const catalog = getDrupalExportSkillCatalog();
    for (const name of DRUPAL_EXPORT_SKILL_NAMES) {
      expect(catalog.has(name)).toBe(true);
      expect(catalog.get(name)!.body.length).toBeGreaterThan(40);
    }
    expect(catalog.has("drupal-article-blog")).toBe(true);
    expect(catalog.has("drupal-layout-paragraphs")).toBe(true);
    expect(catalog.has("drupal-informational-page")).toBe(true);
    expect(catalog.has("drupal-media-files-views")).toBe(true);
    const defs = createDrupalExportSkillDefinitions();
    expect(defs.map((d) => d.name).sort()).toEqual([...DRUPAL_EXPORT_SKILL_NAMES].sort());
  });

  it("merges Drupal export skills into the agent skill catalog and plan allowlist", () => {
    resetMigrationSkillCatalogForTests();
    const merged = getMigrationSkillCatalog();
    expect(merged.has("page-region-discovery")).toBe(true);
    expect(merged.has("drupal-sdc-migration")).toBe(true);
    expect(merged.has("drupal-article-blog")).toBe(true);
    expect(merged.has("drupal-media-files-views")).toBe(true);

    expect(KNOWN_SKILL_NAMES.has("drupal-layout-paragraphs")).toBe(true);
    expect(KNOWN_SKILL_NAMES.has("drupal-informational-page")).toBe(true);
  });

  it("builds drupal-media tags and classifies legacy embeds; registry includes views_embed", () => {
    const tag = buildDrupalMediaTag({
      uuid: "11111111-2222-3333-4444-555555555555",
      viewMode: "wide",
      alt: 'City "hall"',
    });
    expect(tag).toContain("data-entity-type=\"media\"");
    expect(tag).toContain("data-entity-uuid=\"11111111-2222-3333-4444-555555555555\"");
    expect(tag).toContain("data-view-mode=\"wide\"");
    expect(tag).toContain("alt=\"City &quot;hall&quot;\"");

    expect(classifyLegacyEmbed('<img src="/a.jpg" alt="A">').kind).toBe("image");
    expect(classifyLegacyEmbed('<a href="/docs/form.pdf">Form</a>').kind).toBe("file");
    expect(classifyLegacyEmbed('<div class="view" data-view-name="news_listing" data-display-id="block_1"></div>')).toMatchObject({
      kind: "views",
      viewId: "news_listing",
      displayId: "block_1",
    });

    const registry = createDefaultDrupalComponentRegistry();
    expect(registry.components.some((c) => c.irBlockType === "views_embed")).toBe(true);
  });
});
