/**
 * Shared Drupal export helpers for Media entities, file links, Views embeds,
 * and `<drupal-media>` placeholders used inside rich_text / Paragraph HTML.
 */

export type DrupalMediaPlaceholderInput = {
  /** Target Media entity UUID after upload (or temporary token before upsert). */
  uuid: string;
  entityType?: "media";
  /** Drupal Media view mode (default `default`). */
  viewMode?: string;
  /** Optional align / caption attrs editors expect. */
  align?: "left" | "center" | "right" | "none";
  caption?: string;
  alt?: string;
};

/**
 * Build a Drupal core Media embed tag suitable for filtered HTML formats
 * that enable the Media Embed filter (`<drupal-media …>`).
 */
export function buildDrupalMediaTag(input: DrupalMediaPlaceholderInput): string {
  const entityType = input.entityType ?? "media";
  const viewMode = input.viewMode ?? "default";
  const attrs = [
    `data-entity-type="${entityType}"`,
    `data-entity-uuid="${escapeAttr(input.uuid)}"`,
    `data-view-mode="${escapeAttr(viewMode)}"`,
  ];
  if (input.align && input.align !== "none") {
    attrs.push(`data-align="${input.align}"`);
  }
  if (input.caption) attrs.push(`data-caption="${escapeAttr(input.caption)}"`);
  if (input.alt) attrs.push(`alt="${escapeAttr(input.alt)}"`);
  return `<drupal-media ${attrs.join(" ")}></drupal-media>`;
}

export function isDrupalMediaTag(html: string): boolean {
  return /<drupal-media\b/i.test(html);
}

export type LegacyEmbedKind = "image" | "file" | "video" | "iframe" | "views" | "unknown";

/**
 * Classify a legacy HTML embed for mapping into media_embed / document_list / views_embed.
 */
export function classifyLegacyEmbed(html: string): {
  kind: LegacyEmbedKind;
  viewId?: string;
  displayId?: string;
  href?: string;
  src?: string;
} {
  const trimmed = html.trim();
  const viewMatch =
    /data-view(?:-name)?=["']([^"']+)["']/i.exec(trimmed) ||
    /views?[\/_-]embed[^"']*["']([^"']+)["']/i.exec(trimmed);
  const displayMatch = /data-display(?:-id)?=["']([^"']+)["']/i.exec(trimmed);
  if (viewMatch || /class=["'][^"']*\bview\b/i.test(trimmed)) {
    return {
      kind: "views",
      viewId: viewMatch?.[1],
      displayId: displayMatch?.[1] ?? "default",
    };
  }

  const src = /(?:src|data-src)=["']([^"']+)["']/i.exec(trimmed)?.[1];
  const href = /href=["']([^"']+)["']/i.exec(trimmed)?.[1];
  if (/<iframe\b/i.test(trimmed)) {
    if (src && /youtube|vimeo|youtu\.be/i.test(src)) return { kind: "video", src };
    return { kind: "iframe", src };
  }
  if (/<img\b/i.test(trimmed) || (src && /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(src))) {
    return { kind: "image", src: src ?? href };
  }
  if (href && /\.(pdf|docx?|xlsx?|pptx?|zip)(\?|$)/i.test(href)) {
    return { kind: "file", href };
  }
  if (src && /youtube|vimeo|youtu\.be/i.test(src)) return { kind: "video", src };
  return { kind: "unknown", src, href };
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
