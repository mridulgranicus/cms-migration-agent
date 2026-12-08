import { describe, expect, it } from "vitest";

import type { CanonicalDocument, TaxonomyRegistry } from "@cms-migrator/core-ir";
import { HerokuSourceAdapter } from "@cms-migrator/source-heroku";
import { createDefaultDrupalComponentRegistry } from "@cms-migrator/target-drupal";
import { HeadlessJsonTargetAdapter } from "@cms-migrator/target-headless-json";

describe("Heroku Source Adapter -> Canonical IR -> Headless JSON Target", () => {
  it("extracts a sanitized record from Heroku Postgres and publishes a portable headless JSON draft", async () => {
    const heroku = new HerokuSourceAdapter({
      legacyOrigin: "https://old-app.herokuapp.com",
      queryPostgres: async (_sql, params) => [
        {
          id: String(params[0]),
          slug: "services/water",
          title: "Water Utility",
          body_html: `<p>Pay online.</p><script>steal()</script>`,
          tags: ["utilities", "residents"],
          media_urls: [{ url: "/uploads/water.pdf", alt: "Rate Sheet", kind: "document" }],
        },
      ],
    });

    const raw = await heroku.extract({ recordId: "42" });
    expect(raw.sourceType).toBe("heroku_postgres");
    expect(raw.slug).toBe("/services/water");
    expect(raw.html).not.toContain("<script");
    expect(raw.rawTags).toEqual(["utilities", "residents"]);

    const taxonomy: TaxonomyRegistry = {
      version: 1,
      vocabularies: [
        {
          id: "audience",
          label: "Audience",
          required: true,
          terms: [{ id: "residents", label: "Residents" }],
        },
      ],
    };

    const headless = new HeadlessJsonTargetAdapter({
      componentRegistry: createDefaultDrupalComponentRegistry(),
      taxonomyRegistry: taxonomy,
    });

    const doc: CanonicalDocument = {
      schemaVersion: "1.0",
      documentId: "heroku-42",
      meta: {
        title: raw.title,
        slug: raw.slug,
        contentType: "page",
        locale: raw.locale,
        canonicalSourceUrl: raw.canonicalUrl,
        legacySourceType: "heroku_postgres",
      },
      taxonomy: [{ vocabularyId: "audience", termIds: ["residents"], confidence: 0.98 }],
      blocks: [{ id: "b1", type: "rich_text", props: { html: raw.html } }],
      media: [],
      redirects: [{ fromPath: "/services/water", toPath: "/services/water", statusCode: 301 }],
    };

    const res = await headless.upsertDraft(doc);
    expect(res.status).toBe("draft");
    expect(headless.drafts.get("heroku-42")?.meta.title).toBe("Water Utility");
  });
});
