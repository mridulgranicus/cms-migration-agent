import { createHash } from "node:crypto";

import {
  cloneTaxonomyRegistry,
  EMPTY_TAXONOMY_REGISTRY,
  mergeTaxonomyRegistries,
  resolveTaxonomyRegistry,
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

import { compileCanonicalToDrupal, type DrupalFieldMapping } from "./ir-to-drupal.js";
import { DrupalJsonApiClient, type DrupalClientConfig } from "./oauth-client.js";
import { createDefaultDrupalComponentRegistry } from "./sdc-registry.js";

export type DrupalAdapterOptions = {
  client: DrupalClientConfig;
  /** Reusable Drupal SDC + Paragraph component registry. */
  componentRegistry?: ComponentRegistry;
  /** Controlled taxonomy registry (optional when `taxonomyFilePath` is set). */
  taxonomyRegistry?: TaxonomyRegistry;
  /** Optional YAML/JSON taxonomy manifest loaded at construction and merged as the controlled base. */
  taxonomyFilePath?: string;
  fieldMapping?: DrupalFieldMapping;
  /** Default Drupal content type machine name for migrated pages. */
  defaultContentType?: string;
};

type JsonApiResourceResponse = {
  data: {
    id: string;
    type: string;
    attributes?: Record<string, unknown>;
  };
};

type JsonApiCollectionResponse = {
  data: Array<{
    id: string;
    type: string;
    attributes?: Record<string, unknown>;
  }>;
};

/**
 * Target CMS Adapter for Drupal 10/11 using:
 * - Core JSON:API
 * - Simple OAuth (OAuth2)
 * - Paragraphs + Single Directory Components (SDC)
 * - Core Media + SHA-256 deduplication
 * - Core Taxonomy
 * - Content Moderation (draft-only writes)
 * - Redirect module
 */
export class DrupalTargetAdapter implements TargetCmsAdapter {
  readonly cmsType = "drupal";
  private readonly api: DrupalJsonApiClient;
  private readonly componentRegistry: ComponentRegistry;
  private taxonomyRegistry: TaxonomyRegistry;
  private readonly fieldMapping: DrupalFieldMapping;
  private readonly defaultContentType: string;
  private readonly mediaCacheBySha256 = new Map<string, UploadMediaResult>();
  private readonly initPromise: Promise<void>;

  constructor(options: DrupalAdapterOptions) {
    this.api = new DrupalJsonApiClient(options.client);
    this.componentRegistry = options.componentRegistry ?? createDefaultDrupalComponentRegistry();
    this.taxonomyRegistry = cloneTaxonomyRegistry(
      options.taxonomyRegistry ?? EMPTY_TAXONOMY_REGISTRY,
    );
    this.fieldMapping = options.fieldMapping ?? {};
    this.defaultContentType = options.defaultContentType ?? "page";
    this.initPromise = this.bootstrapTaxonomy(options);
  }

  private async bootstrapTaxonomy(options: DrupalAdapterOptions): Promise<void> {
    this.taxonomyRegistry = await resolveTaxonomyRegistry({
      taxonomyRegistry: options.taxonomyRegistry,
      taxonomyFilePath: options.taxonomyFilePath,
    });
  }

  /** Ensures optional taxonomy file resolution has completed. */
  async ready(): Promise<this> {
    await this.initPromise;
    return this;
  }

  async discoverSchema(): Promise<TargetCmsSchema> {
    const taxonomyRegistry = await this.listTaxonomy();
    return {
      cmsType: this.cmsType,
      contentTypes: [
        {
          id: this.defaultContentType,
          label: "Page",
          fields: [
            "title",
            "path",
            "moderation_state",
            this.fieldMapping.componentsField ?? "field_components",
            ...taxonomyRegistry.vocabularies.map(
              (voc) => this.fieldMapping.taxonomyFieldMap?.[voc.id] ?? `field_${voc.id}`,
            ),
          ],
        },
      ],
      componentRegistry: this.componentRegistry,
      taxonomyRegistry,
    };
  }

  applyTaxonomyRegistry(
    registry: TaxonomyRegistry,
    options?: { merge?: boolean },
  ): TaxonomyRegistry {
    this.taxonomyRegistry = options?.merge
      ? mergeTaxonomyRegistries(this.taxonomyRegistry, registry)
      : cloneTaxonomyRegistry(registry);
    return this.taxonomyRegistry;
  }

  /**
   * Syncs live Drupal taxonomy_term UUIDs onto the configured controlled vocabularies
   * (inline and/or optional taxonomy file) so machine IDs resolve to Drupal entity refs.
   */
  async listTaxonomy(): Promise<TaxonomyRegistry> {
    await this.initPromise;
    const enrichedVocabs = [];
    for (const vocab of this.taxonomyRegistry.vocabularies) {
      try {
        const res = await this.api.requestJsonApi<JsonApiCollectionResponse>(
          "GET",
          `/taxonomy_term/${vocab.id}`,
        );
        const byName = new Map<string, string>();
        for (const item of res.data ?? []) {
          const name = String(item.attributes?.name ?? "").trim().toLowerCase();
          if (name) byName.set(name, item.id);
        }
        enrichedVocabs.push({
          ...vocab,
          terms: vocab.terms.map((term) => ({
            ...term,
            externalId:
              term.externalId ??
              byName.get(term.label.toLowerCase()) ??
              byName.get(term.id.toLowerCase()),
          })),
        });
      } catch {
        // Keep local registry if live vocabulary endpoint is not yet provisioned.
        enrichedVocabs.push(vocab);
      }
    }
    this.taxonomyRegistry = { version: 1, vocabularies: enrichedVocabs };
    return this.taxonomyRegistry;
  }

  async uploadMedia(asset: MediaAssetRef, bytes: Uint8Array): Promise<UploadMediaResult> {
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const cached = this.mediaCacheBySha256.get(sha256);
    if (cached) {
      return { ...cached, assetId: asset.assetId, deduplicated: true };
    }

    const isImage = asset.mimeType.startsWith("image/");
    const bundle = isImage ? "image" : "document";
    const fileField = isImage ? "field_media_image" : "field_media_document";

    const fileUpload = await this.api.uploadBinary(
      `/media/${bundle}/${fileField}`,
      asset.filename,
      bytes,
    );

    const mediaRes = await this.api.requestJsonApi<JsonApiResourceResponse>(
      "POST",
      `/media/${bundle}`,
      {
        data: {
          type: `media--${bundle}`,
          attributes: {
            name: asset.title ?? asset.filename,
            status: true,
          },
          relationships: {
            [fileField]: {
              data: {
                type: "file--file",
                id: fileUpload.data.id,
                ...(isImage && asset.alt ? { meta: { alt: asset.alt } } : {}),
              },
            },
          },
        },
      },
    );

    const fileUrl = String(
      (fileUpload.data.attributes?.uri as { url?: string } | undefined)?.url ??
        `/sites/default/files/${asset.filename}`,
    );

    const result: UploadMediaResult = {
      assetId: asset.assetId,
      targetMediaId: mediaRes.data.id,
      targetUrl: fileUrl,
      deduplicated: false,
    };
    this.mediaCacheBySha256.set(sha256, result);
    return result;
  }

  async upsertDraft(doc: CanonicalDocument): Promise<UpsertDraftResult> {
    await this.initPromise;
    const blockCheck = validateBlocksAgainstRegistry(doc.blocks, this.componentRegistry);
    if (!blockCheck.ok) {
      throw new Error(`Component registry validation failed: ${blockCheck.errors.join("; ")}`);
    }

    const taxCheck = validateTaxonomyAssignments(doc.taxonomy, this.taxonomyRegistry);
    if (!taxCheck.ok) {
      throw new Error(`Taxonomy validation failed: ${taxCheck.errors.join("; ")}`);
    }

    const compiled = compileCanonicalToDrupal(
      doc,
      this.componentRegistry,
      this.taxonomyRegistry,
      this.fieldMapping,
    );

    // 1. Create each Paragraph entity in order.
    const createdParagraphRefs: Array<{ type: string; id: string; revisionId?: string }> = [];
    for (const p of compiled.paragraphs) {
      const created = await this.api.requestJsonApi<JsonApiResourceResponse>(
        "POST",
        p.resourcePath,
        p.body,
      );
      createdParagraphRefs.push({
        type: created.data.type,
        id: created.data.id,
        revisionId:
          typeof created.data.attributes?.drupal_internal__revision_id === "number" ||
          typeof created.data.attributes?.drupal_internal__revision_id === "string"
            ? String(created.data.attributes.drupal_internal__revision_id)
            : undefined,
      });
    }

    // 2. Create the draft Node referencing the created Paragraphs and Taxonomy Terms.
    const nodePayload = compiled.buildNodePayload(createdParagraphRefs);
    const createdNode = await this.api.requestJsonApi<JsonApiResourceResponse>(
      "POST",
      `/node/${compiled.contentType}`,
      nodePayload,
    );

    return {
      targetId: createdNode.data.id,
      targetPath: doc.meta.slug,
      status: "draft",
      createdParagraphIds: createdParagraphRefs.map((r) => r.id),
      rawResponseSummary: {
        type: createdNode.data.type,
        id: createdNode.data.id,
      },
    };
  }

  async createRedirect(redirect: RedirectSpec): Promise<RedirectResult> {
    const statusCode = redirect.statusCode ?? 301;
    const res = await this.api.requestJsonApi<JsonApiResourceResponse>(
      "POST",
      "/redirect/redirect",
      {
        data: {
          type: "redirect--redirect",
          attributes: {
            redirect_source: { path: redirect.fromPath.replace(/^\/+/, "") },
            redirect_redirect: { uri: `internal:${redirect.toPath}` },
            status_code: statusCode,
          },
        },
      },
    );
    return {
      fromPath: redirect.fromPath,
      toPath: redirect.toPath,
      statusCode,
      targetRedirectId: res.data.id,
    };
  }

  async deleteDraft(targetId: string): Promise<{ deleted: true; targetId: string }> {
    await this.api.requestJsonApi("DELETE", `/node/${this.defaultContentType}/${targetId}`);
    return { deleted: true, targetId };
  }
}
