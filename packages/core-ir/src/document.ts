import * as v from "valibot";

import { ComponentBlockSchema } from "./blocks.js";
import { TaxonomyAssignmentSchema } from "./taxonomy.js";

/**
 * Canonical Intermediate Representation (IR) of a single migrated page.
 *
 * Stored as portable JSON so it can compile into Drupal (Paragraphs + SDC),
 * any headless CMS, or a static/decoupled frontend without re-scraping.
 */

export const MediaAssetRefSchema = v.object({
  /** Deterministic content-addressed key (e.g. sha256:<hex>). */
  assetId: v.pipe(v.string(), v.minLength(1)),
  sourceUrl: v.pipe(v.string(), v.minLength(1)),
  filename: v.pipe(v.string(), v.minLength(1)),
  mimeType: v.pipe(v.string(), v.minLength(1)),
  alt: v.optional(v.string()),
  title: v.optional(v.string()),
  sizeBytes: v.optional(v.number()),
  /** Target CMS media UUID or S3/CDN URL once uploaded. */
  targetMediaId: v.optional(v.string()),
  targetUrl: v.optional(v.string()),
});

export const RedirectSpecSchema = v.object({
  fromPath: v.pipe(v.string(), v.minLength(1)),
  toPath: v.pipe(v.string(), v.minLength(1)),
  statusCode: v.optional(v.picklist([301, 302, 307, 308])),
});

export const PageMetaSchema = v.object({
  title: v.pipe(v.string(), v.minLength(1)),
  slug: v.pipe(v.string(), v.minLength(1)),
  /** Target content type machine name (e.g. "page", "article", "service"). */
  contentType: v.pipe(v.string(), v.minLength(1)),
  locale: v.pipe(v.string(), v.minLength(2)),
  summary: v.optional(v.string()),
  seoTitle: v.optional(v.string()),
  seoDescription: v.optional(v.string()),
  canonicalSourceUrl: v.pipe(v.string(), v.minLength(1)),
  legacySourceType: v.picklist(["web_scrape", "heroku_postgres", "heroku_api", "manual"]),
  publishedAt: v.optional(v.string()),
  updatedAt: v.optional(v.string()),
  parentPath: v.optional(v.string()),
});

export const CanonicalDocumentSchema = v.object({
  schemaVersion: v.literal("1.0"),
  documentId: v.pipe(v.string(), v.minLength(1)),
  meta: PageMetaSchema,
  taxonomy: v.array(TaxonomyAssignmentSchema),
  blocks: v.pipe(v.array(ComponentBlockSchema), v.minLength(1)),
  media: v.array(MediaAssetRefSchema),
  redirects: v.array(RedirectSpecSchema),
  /** Arbitrary adapter-neutral provenance metadata (e.g. Heroku table/row id). */
  provenance: v.optional(v.record(v.string(), v.unknown())),
});

export type MediaAssetRef = v.InferOutput<typeof MediaAssetRefSchema>;
export type RedirectSpec = v.InferOutput<typeof RedirectSpecSchema>;
export type PageMeta = v.InferOutput<typeof PageMetaSchema>;
export type CanonicalDocument = v.InferOutput<typeof CanonicalDocumentSchema>;

export function parseCanonicalDocument(input: unknown): CanonicalDocument {
  return v.parse(CanonicalDocumentSchema, input);
}
