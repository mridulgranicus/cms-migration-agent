import * as v from "valibot";

/**
 * Semantic, CMS-agnostic reusable component blocks.
 *
 * These are portable across Drupal (Paragraphs + Single Directory Components),
 * headless CMSs (Strapi, Directus, Contentful, Sanity), and decoupled frontends
 * (Next.js, Astro). No proprietary page-builder or Sigma layout markup is allowed.
 */

export const LinkActionSchema = v.object({
  label: v.pipe(v.string(), v.minLength(1)),
  href: v.pipe(v.string(), v.minLength(1)),
  /** Canonical internal link key when pointing to another migrated page. */
  linkKey: v.optional(v.string()),
  openInNewTab: v.optional(v.boolean()),
});

export const HeroBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("hero"),
  props: v.object({
    heading: v.pipe(v.string(), v.minLength(1)),
    subheading: v.optional(v.string()),
    imageAssetId: v.optional(v.string()),
    imageAlt: v.optional(v.string()),
    cta: v.optional(LinkActionSchema),
  }),
});

export const RichTextBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("rich_text"),
  props: v.object({
    /** Sanitized semantic HTML (no scripts, event handlers, or inline styles). */
    html: v.string(),
    /** Optional Markdown projection for headless consumers. */
    markdown: v.optional(v.string()),
  }),
});

export const AccordionItemSchema = v.object({
  title: v.pipe(v.string(), v.minLength(1)),
  bodyHtml: v.string(),
  bodyMarkdown: v.optional(v.string()),
  expandedByDefault: v.optional(v.boolean()),
});

export const AccordionGroupBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("accordion_group"),
  props: v.object({
    heading: v.optional(v.string()),
    items: v.pipe(v.array(AccordionItemSchema), v.minLength(1)),
  }),
});

export const DataTableBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("data_table"),
  props: v.object({
    caption: v.optional(v.string()),
    headers: v.array(v.string()),
    rows: v.array(v.array(v.string())),
  }),
});

export const CalloutBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("callout"),
  props: v.object({
    tone: v.picklist(["info", "warning", "success", "important"]),
    title: v.optional(v.string()),
    bodyHtml: v.string(),
    action: v.optional(LinkActionSchema),
  }),
});

export const CardItemSchema = v.object({
  title: v.pipe(v.string(), v.minLength(1)),
  summary: v.optional(v.string()),
  imageAssetId: v.optional(v.string()),
  imageAlt: v.optional(v.string()),
  action: v.optional(LinkActionSchema),
});

export const CardGridBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("card_grid"),
  props: v.object({
    heading: v.optional(v.string()),
    columns: v.optional(v.picklist([2, 3, 4])),
    cards: v.pipe(v.array(CardItemSchema), v.minLength(1)),
  }),
});

export const MediaEmbedBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("media_embed"),
  props: v.object({
    kind: v.picklist(["image", "video", "iframe", "file", "remote_video"]),
    assetId: v.optional(v.string()),
    externalUrl: v.optional(v.string()),
    title: v.optional(v.string()),
    alt: v.optional(v.string()),
    caption: v.optional(v.string()),
    /** Drupal Media view mode when compiling to `<drupal-media>` / Media reference. */
    viewMode: v.optional(v.string()),
  }),
});

/**
 * Embedded Drupal View (block/page display). Prefer registry Paragraph over
 * raw View markup in rich_text.
 */
export const ViewsEmbedBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("views_embed"),
  props: v.object({
    /** Views machine name (e.g. `news_listing`). */
    viewId: v.pipe(v.string(), v.minLength(1)),
    /** Display id (e.g. `block_1`, `page_1`, `default`). */
    displayId: v.pipe(v.string(), v.minLength(1)),
    title: v.optional(v.string()),
    /** Optional contextual arguments as strings. */
    arguments: v.optional(v.array(v.string())),
    /** When migrating unknown legacy embeds, preserve source HTML for editors. */
    fallbackHtml: v.optional(v.string()),
  }),
});

export const DocumentListBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("document_list"),
  props: v.object({
    heading: v.optional(v.string()),
    items: v.pipe(
      v.array(
        v.object({
          title: v.pipe(v.string(), v.minLength(1)),
          assetId: v.pipe(v.string(), v.minLength(1)),
          mimeType: v.optional(v.string()),
          fileSizeBytes: v.optional(v.number()),
        }),
      ),
      v.minLength(1),
    ),
  }),
});

export const CtaBannerBlockSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  type: v.literal("cta_banner"),
  props: v.object({
    heading: v.pipe(v.string(), v.minLength(1)),
    body: v.optional(v.string()),
    primaryAction: LinkActionSchema,
    secondaryAction: v.optional(LinkActionSchema),
  }),
});

export const ComponentBlockSchema = v.variant("type", [
  HeroBlockSchema,
  RichTextBlockSchema,
  AccordionGroupBlockSchema,
  DataTableBlockSchema,
  CalloutBlockSchema,
  CardGridBlockSchema,
  MediaEmbedBlockSchema,
  ViewsEmbedBlockSchema,
  DocumentListBlockSchema,
  CtaBannerBlockSchema,
]);

export type ComponentBlock = v.InferOutput<typeof ComponentBlockSchema>;
export type ComponentBlockType = ComponentBlock["type"];
