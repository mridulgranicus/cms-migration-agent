import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  EMPTY_TAXONOMY_REGISTRY,
  loadTaxonomyRegistryFromFile,
  mergeTaxonomyRegistries,
  parseTaxonomyRegistryText,
  resolveTaxonomyRegistry,
  validateTaxonomyAssignments,
  type TaxonomyRegistry,
} from "@cms-migrator/core-ir";
import { createDefaultDrupalComponentRegistry } from "@cms-migrator/target-drupal";
import { HeadlessJsonTargetAdapter } from "@cms-migrator/target-headless-json";

const here = dirname(fileURLToPath(import.meta.url));
const exampleTaxonomyPath = join(here, "../examples/drupal-sdc/taxonomy.yaml");

describe("Optional taxonomy manifest (YAML/JSON)", () => {
  it("parses the example taxonomy.yaml into a controlled registry", async () => {
    const text = await readFile(exampleTaxonomyPath, "utf8");
    const registry = parseTaxonomyRegistryText(text, "yaml");
    expect(registry.version).toBe(1);
    expect(registry.vocabularies.map((v) => v.id)).toEqual([
      "topic",
      "audience",
      "content_category",
    ]);
    expect(registry.vocabularies[0]?.terms[0]?.synonyms).toContain("parks");
  });

  it("loads from file and treats missing path as optional null", async () => {
    expect(await loadTaxonomyRegistryFromFile(undefined)).toBeNull();
    expect(await loadTaxonomyRegistryFromFile("")).toBeNull();

    const loaded = await loadTaxonomyRegistryFromFile(exampleTaxonomyPath);
    expect(loaded?.vocabularies).toHaveLength(3);
  });

  it("merges file base with overlay externalIds and synonyms", () => {
    const base: TaxonomyRegistry = {
      version: 1,
      vocabularies: [
        {
          id: "topic",
          label: "Topic",
          required: true,
          terms: [
            {
              id: "parks-recreation",
              label: "Parks & Recreation",
              synonyms: ["parks"],
            },
          ],
        },
      ],
    };
    const overlay: TaxonomyRegistry = {
      version: 1,
      vocabularies: [
        {
          id: "topic",
          label: "Topic",
          multiSelect: true,
          terms: [
            {
              id: "parks-recreation",
              label: "Parks & Recreation",
              synonyms: ["trails"],
              externalId: "uuid-parks",
            },
            { id: "public-safety", label: "Public Safety" },
          ],
        },
        {
          id: "audience",
          label: "Audience",
          terms: [{ id: "residents", label: "Residents" }],
        },
      ],
    };

    const merged = mergeTaxonomyRegistries(base, overlay);
    const topic = merged.vocabularies.find((v) => v.id === "topic");
    expect(topic?.multiSelect).toBe(true);
    expect(topic?.required).toBe(true);
    expect(topic?.terms).toHaveLength(2);
    expect(topic?.terms.find((t) => t.id === "parks-recreation")?.synonyms).toEqual([
      "parks",
      "trails",
    ]);
    expect(topic?.terms.find((t) => t.id === "parks-recreation")?.externalId).toBe("uuid-parks");
    expect(merged.vocabularies.map((v) => v.id)).toEqual(["topic", "audience"]);
  });

  it("resolveTaxonomyRegistry prefers file base + inline overlay, else empty", async () => {
    const empty = await resolveTaxonomyRegistry({});
    expect(empty).toEqual(EMPTY_TAXONOMY_REGISTRY);

    const fromFile = await resolveTaxonomyRegistry({ taxonomyFilePath: exampleTaxonomyPath });
    expect(fromFile.vocabularies).toHaveLength(3);

    const mixed = await resolveTaxonomyRegistry({
      taxonomyFilePath: exampleTaxonomyPath,
      taxonomyRegistry: {
        version: 1,
        vocabularies: [
          {
            id: "topic",
            label: "Topic",
            terms: [
              {
                id: "parks-recreation",
                label: "Parks & Recreation",
                externalId: "live-uuid",
              },
            ],
          },
        ],
      },
    });
    const parks = mixed.vocabularies
      .find((v) => v.id === "topic")
      ?.terms.find((t) => t.id === "parks-recreation");
    expect(parks?.externalId).toBe("live-uuid");
    expect(parks?.synonyms).toContain("parks");
  });

  it("Headless adapter loads optional taxonomyFilePath and supports applyTaxonomyRegistry", async () => {
    const adapter = await new HeadlessJsonTargetAdapter({
      componentRegistry: createDefaultDrupalComponentRegistry(),
      taxonomyFilePath: exampleTaxonomyPath,
    }).ready();

    const listed = await adapter.listTaxonomy();
    expect(listed.vocabularies.map((v) => v.id)).toContain("audience");

    const check = validateTaxonomyAssignments(
      [
        { vocabularyId: "topic", termIds: ["parks-recreation"], confidence: 0.99 },
        { vocabularyId: "audience", termIds: ["residents"], confidence: 0.99 },
      ],
      listed,
    );
    expect(check.ok).toBe(true);

    adapter.applyTaxonomyRegistry(
      {
        version: 1,
        vocabularies: [
          {
            id: "department",
            label: "Department",
            terms: [{ id: "parks", label: "Parks" }],
          },
        ],
      },
      { merge: true },
    );
    const after = await adapter.listTaxonomy();
    expect(after.vocabularies.map((v) => v.id)).toContain("department");
  });
});
