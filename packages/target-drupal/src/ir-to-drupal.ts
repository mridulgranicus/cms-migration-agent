import type {
  CanonicalDocument,
  ComponentBlock,
  ComponentRegistry,
  TaxonomyRegistry,
} from "@cms-migrator/core-ir";

/**
 * Deterministic compiler from Canonical IR -> Drupal JSON:API payloads.
 *
 * Maps each IR block to a Drupal Paragraph entity (1:1 with reusable SDC
 * components), wires controlled Taxonomy Term entity references, and always
 * enforces `status: false` + `moderation_state: "draft"` so nothing publishes
 * without human editorial review.
 */

export type DrupalParagraphPayload = {
  bundle: string;
  componentId: string;
  resourcePath: string;
  body: {
    data: {
      type: string;
      attributes: Record<string, unknown>;
      relationships?: Record<string, unknown>;
    };
  };
};

export type DrupalCompiledPage = {
  contentType: string;
  paragraphs: DrupalParagraphPayload[];
  buildNodePayload: (
    createdParagraphRefs: Array<{ type: string; id: string; revisionId?: string }>,
  ) => {
    data: {
      type: string;
      attributes: Record<string, unknown>;
      relationships: Record<string, unknown>;
    };
  };
};

export type DrupalFieldMapping = {
  /** Node field holding ordered Paragraph references (default: `field_components`). */
  componentsField?: string;
  /** Map from IR vocabularyId -> Drupal node entity-reference field name (e.g. `topic` -> `field_topics`). */
  taxonomyFieldMap?: Record<string, string>;
  /** Drupal text format machine name for sanitized HTML (default: `basic_html`). */
  textFormat?: string;
};

function compileBlockAttributes(
  block: ComponentBlock,
  textFormat: string,
): Record<string, unknown> {
  switch (block.type) {
    case "hero":
      return {
        field_heading: block.props.heading,
        ...(block.props.subheading ? { field_subheading: block.props.subheading } : {}),
        ...(block.props.cta
          ? { field_cta: { uri: block.props.cta.href, title: block.props.cta.label } }
          : {}),
      };
    case "rich_text":
      return {
        field_body: { value: block.props.html, format: textFormat },
      };
    case "accordion_group":
      return {
        ...(block.props.heading ? { field_heading: block.props.heading } : {}),
        field_items_json: JSON.stringify(block.props.items),
      };
    case "data_table":
      return {
        ...(block.props.caption ? { field_caption: block.props.caption } : {}),
        field_table_json: JSON.stringify({ headers: block.props.headers, rows: block.props.rows }),
      };
    case "callout":
      return {
        field_tone: block.props.tone,
        ...(block.props.title ? { field_title: block.props.title } : {}),
        field_body: { value: block.props.bodyHtml, format: textFormat },
      };
    case "card_grid":
      return {
        ...(block.props.heading ? { field_heading: block.props.heading } : {}),
        field_columns: block.props.columns ?? 3,
        field_cards_json: JSON.stringify(block.props.cards),
      };
    case "media_embed":
      return {
        field_media_kind: block.props.kind,
        ...(block.props.externalUrl ? { field_external_url: block.props.externalUrl } : {}),
        ...(block.props.title ? { field_title: block.props.title } : {}),
        ...(block.props.caption ? { field_caption: block.props.caption } : {}),
        ...(block.props.viewMode ? { field_view_mode: block.props.viewMode } : {}),
      };
    case "views_embed":
      return {
        field_view_id: block.props.viewId,
        field_display_id: block.props.displayId,
        ...(block.props.title ? { field_title: block.props.title } : {}),
        ...(block.props.arguments ? { field_arguments_json: JSON.stringify(block.props.arguments) } : {}),
        ...(block.props.fallbackHtml
          ? { field_fallback: { value: block.props.fallbackHtml, format: textFormat } }
          : {}),
      };
    case "document_list":
      return {
        ...(block.props.heading ? { field_heading: block.props.heading } : {}),
        field_documents_json: JSON.stringify(block.props.items),
      };
    case "cta_banner":
      return {
        field_heading: block.props.heading,
        ...(block.props.body ? { field_body: block.props.body } : {}),
        field_primary_action: {
          uri: block.props.primaryAction.href,
          title: block.props.primaryAction.label,
        },
      };
  }
}

export function compileCanonicalToDrupal(
  doc: CanonicalDocument,
  componentRegistry: ComponentRegistry,
  taxonomyRegistry: TaxonomyRegistry,
  mapping: DrupalFieldMapping = {},
): DrupalCompiledPage {
  const textFormat = mapping.textFormat ?? "basic_html";
  const componentsField = mapping.componentsField ?? "field_components";
  const componentByType = new Map(componentRegistry.components.map((c) => [c.irBlockType, c]));
  const mediaByAssetId = new Map(doc.media.map((m) => [m.assetId, m]));

  const paragraphs: DrupalParagraphPayload[] = doc.blocks.map((block) => {
    const def = componentByType.get(block.type);
    const bundle = def?.cmsBundle ?? block.type;
    const relationships: Record<string, unknown> = {};

    // Attach Drupal Media entity reference when an uploaded targetMediaId is available.
    const propsObj = block.props as Record<string, unknown>;
    const assetId =
      typeof propsObj.imageAssetId === "string"
        ? propsObj.imageAssetId
        : typeof propsObj.assetId === "string"
          ? propsObj.assetId
          : undefined;
    if (assetId) {
      const media = mediaByAssetId.get(assetId);
      if (media?.targetMediaId) {
        relationships.field_media = {
          data: {
            type: media.mimeType.startsWith("image/") ? "media--image" : "media--document",
            id: media.targetMediaId,
          },
        };
      }
    }

    return {
      bundle,
      componentId: def?.componentId ?? `drupal_sdc:${bundle}`,
      resourcePath: `/paragraph/${bundle}`,
      body: {
        data: {
          type: `paragraph--${bundle}`,
          attributes: compileBlockAttributes(block, textFormat),
          ...(Object.keys(relationships).length > 0 ? { relationships } : {}),
        },
      },
    };
  });

  // Build Drupal taxonomy_term entity relationships from Canonical taxonomy bindings.
  const vocabById = new Map(taxonomyRegistry.vocabularies.map((voc) => [voc.id, voc]));
  const taxonomyRelationships: Record<string, unknown> = {};

  for (const assignment of doc.taxonomy) {
    const vocab = vocabById.get(assignment.vocabularyId);
    if (!vocab) continue;
    const fieldName = mapping.taxonomyFieldMap?.[vocab.id] ?? `field_${vocab.id}`;
    const termById = new Map(vocab.terms.map((t) => [t.id, t]));
    const refs = assignment.termIds
      .map((termId) => {
        const term = termById.get(termId);
        const drupalUuid = term?.externalId;
        return drupalUuid
          ? { type: `taxonomy_term--${vocab.id}`, id: drupalUuid }
          : null;
      })
      .filter((x): x is { type: string; id: string } => x !== null);

    if (refs.length > 0) {
      taxonomyRelationships[fieldName] = {
        data: vocab.multiSelect === false ? refs[0] : refs,
      };
    }
  }

  return {
    contentType: doc.meta.contentType,
    paragraphs,
    buildNodePayload: (createdParagraphRefs) => ({
      data: {
        type: `node--${doc.meta.contentType}`,
        attributes: {
          title: doc.meta.title,
          // CRITICAL SAFETY INVARIANT: drafts only — never auto-publish.
          status: false,
          moderation_state: "draft",
          path: { alias: doc.meta.slug },
          ...(doc.meta.summary ? { field_summary: doc.meta.summary } : {}),
          field_canonical_source_url: doc.meta.canonicalSourceUrl,
          field_ir_schema_version: doc.schemaVersion,
        },
        relationships: {
          [componentsField]: {
            data: createdParagraphRefs.map((ref) => ({
              type: ref.type,
              id: ref.id,
              ...(ref.revisionId ? { meta: { target_revision_id: ref.revisionId } } : {}),
            })),
          },
          ...taxonomyRelationships,
        },
      },
    }),
  };
}
