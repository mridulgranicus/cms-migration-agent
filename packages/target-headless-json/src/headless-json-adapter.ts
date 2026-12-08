import { createHash } from "node:crypto";

import {
  validateBlocksAgainstRegistry,
  validateTaxonomyAssignments,
  type CanonicalDocument,
  type ComponentRegistry,
  type MediaAssetRef,
  type RedirectResult,
  type RedirectSpec,
  type TargetCmsAdapter,
  type TargetCmsSchema,
  type TaxonomyRegistry,
  type UploadMediaResult,
  type UpsertDraftResult,
} from "@cms-migrator/core-ir";

/**
 * Headless-CMS-ready JSON adapter.
 *
 * Emits portable, taxonomy-indexed JSON documents and redirects that can feed
 * Next.js / Astro / S3+CloudFront immediately or serve as the starting template
 * for Strapi, Directus, Contentful, or Sanity adapters.
 */
export class HeadlessJsonTargetAdapter implements TargetCmsAdapter {
  readonly cmsType = "headless-json";
  readonly drafts = new Map<string, CanonicalDocument>();
  readonly media = new Map<string, { asset: MediaAssetRef; bytes: Uint8Array }>();
  readonly redirects: RedirectSpec[] = [];

  private readonly componentRegistry: ComponentRegistry;
  private readonly taxonomyRegistry: TaxonomyRegistry;

  constructor(options: {
    componentRegistry: ComponentRegistry;
    taxonomyRegistry: TaxonomyRegistry;
  }) {
    this.componentRegistry = options.componentRegistry;
    this.taxonomyRegistry = options.taxonomyRegistry;
  }

  async discoverSchema(): Promise<TargetCmsSchema> {
    return {
      cmsType: this.cmsType,
      contentTypes: [{ id: "page", label: "Headless Page", fields: ["meta", "taxonomy", "blocks", "media"] }],
      componentRegistry: this.componentRegistry,
      taxonomyRegistry: this.taxonomyRegistry,
    };
  }

  async listTaxonomy(): Promise<TaxonomyRegistry> {
    return this.taxonomyRegistry;
  }

  async uploadMedia(asset: MediaAssetRef, bytes: Uint8Array): Promise<UploadMediaResult> {
    const sha = createHash("sha256").update(bytes).digest("hex");
    const existing = this.media.has(sha);
    if (!existing) {
      this.media.set(sha, { asset, bytes });
    }
    return {
      assetId: asset.assetId,
      targetMediaId: `sha256:${sha}`,
      targetUrl: `/media/${sha}/${asset.filename}`,
      deduplicated: existing,
    };
  }

  async upsertDraft(doc: CanonicalDocument): Promise<UpsertDraftResult> {
    const blockCheck = validateBlocksAgainstRegistry(doc.blocks, this.componentRegistry);
    if (!blockCheck.ok) {
      throw new Error(`Headless component validation failed: ${blockCheck.errors.join("; ")}`);
    }
    const taxCheck = validateTaxonomyAssignments(doc.taxonomy, this.taxonomyRegistry);
    if (!taxCheck.ok) {
      throw new Error(`Headless taxonomy validation failed: ${taxCheck.errors.join("; ")}`);
    }
    this.drafts.set(doc.documentId, doc);
    return {
      targetId: doc.documentId,
      targetPath: doc.meta.slug,
      status: "draft",
    };
  }

  async createRedirect(redirect: RedirectSpec): Promise<RedirectResult> {
    const statusCode = redirect.statusCode ?? 301;
    this.redirects.push({ ...redirect, statusCode });
    return { fromPath: redirect.fromPath, toPath: redirect.toPath, statusCode };
  }

  async deleteDraft(targetId: string): Promise<{ deleted: true; targetId: string }> {
    this.drafts.delete(targetId);
    return { deleted: true, targetId };
  }
}
