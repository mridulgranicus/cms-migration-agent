import type { ComponentRegistry } from "./component-registry.js";
import type { CanonicalDocument, MediaAssetRef, RedirectSpec } from "./document.js";
import type { TaxonomyRegistry } from "./taxonomy.js";

/**
 * Raw content record produced by any SourceAdapter (web scraper, Heroku Postgres,
 * Heroku API, etc.) before taxonomy classification and component mapping.
 */
export type RawSourceRecord = {
  sourceType: "web_scrape" | "heroku_postgres" | "heroku_api";
  sourceId: string;
  canonicalUrl: string;
  slug: string;
  title: string;
  locale: string;
  summary?: string;
  html: string;
  publishedAt?: string;
  updatedAt?: string;
  /** Any pre-existing tags/categories from Heroku or meta tags to seed taxonomy classification. */
  rawTags: string[];
  discoveredMediaUrls: Array<{
    url: string;
    alt?: string;
    kind: "image" | "document" | "video";
  }>;
  discoveredLinks: Array<{
    href: string;
    label: string;
    internal: boolean;
  }>;
  provenance?: Record<string, unknown>;
};

export interface SourceAdapter {
  readonly id: string;
  readonly kind: RawSourceRecord["sourceType"];
  extract(input: Record<string, unknown>): Promise<RawSourceRecord>;
}

export type TargetCmsSchema = {
  cmsType: string;
  contentTypes: Array<{
    id: string;
    label: string;
    fields: string[];
  }>;
  componentRegistry: ComponentRegistry;
  taxonomyRegistry: TaxonomyRegistry;
};

export type UpsertDraftResult = {
  targetId: string;
  targetPath: string;
  status: "draft";
  createdParagraphIds?: string[];
  rawResponseSummary?: Record<string, unknown>;
};

export type UploadMediaResult = {
  assetId: string;
  targetMediaId: string;
  targetUrl: string;
  deduplicated: boolean;
};

export type RedirectResult = {
  fromPath: string;
  toPath: string;
  statusCode: number;
  targetRedirectId?: string;
};

/**
 * Pluggable Target CMS Adapter contract.
 *
 * Implement this once per CMS (Drupal JSON:API, Strapi, Directus, Contentful,
 * Sanity, OpenCities, or static Headless JSON). Every write MUST land as a draft
 * (unpublished / moderation draft) unless explicitly promoted outside the agent.
 */
export interface TargetCmsAdapter {
  readonly cmsType: string;
  discoverSchema(): Promise<TargetCmsSchema>;
  listTaxonomy(): Promise<TaxonomyRegistry>;
  uploadMedia(asset: MediaAssetRef, bytes: Uint8Array): Promise<UploadMediaResult>;
  upsertDraft(doc: CanonicalDocument): Promise<UpsertDraftResult>;
  createRedirect(redirect: RedirectSpec): Promise<RedirectResult>;
  deleteDraft(targetId: string): Promise<{ deleted: true; targetId: string }>;
  /**
   * Optional: apply a Git-/run-supplied taxonomy manifest at runtime.
   * When `merge` is true, merges into the configured registry; otherwise replaces it.
   */
  applyTaxonomyRegistry?(
    registry: TaxonomyRegistry,
    options?: { merge?: boolean },
  ): TaxonomyRegistry;
}
