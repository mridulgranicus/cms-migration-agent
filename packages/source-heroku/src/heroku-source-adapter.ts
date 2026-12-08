import type { RawSourceRecord, SourceAdapter } from "@cms-migrator/core-ir";
import { sanitizeHtmlFragment } from "@cms-migrator/source-web";

/**
 * Direct Heroku extraction adapter (for Heroku -> AWS migrations where you own
 * the Heroku app and want lossless structured records instead of HTML scraping).
 *
 * Supports two modes:
 * 1. `heroku_postgres` — executes a read-only parameterized query against Heroku Postgres
 * 2. `heroku_api` — fetches JSON records from an authenticated Heroku export endpoint
 */

export type HerokuRow = {
  id: string | number;
  slug: string;
  title: string;
  body_html?: string;
  summary?: string;
  locale?: string;
  tags?: string[] | string;
  media_urls?: Array<{ url: string; alt?: string; kind?: "image" | "document" | "video" }>;
  published_at?: string;
  updated_at?: string;
  extra?: Record<string, unknown>;
};

export type HerokuPostgresRunner = (
  sql: string,
  params: unknown[],
) => Promise<HerokuRow[]>;

export type HerokuSourceOptions = {
  /** Base origin of the legacy Heroku site (used to construct canonical URLs & redirects). */
  legacyOrigin: string;
  /** Optional read-only Postgres query runner for direct Heroku Postgres reads. */
  queryPostgres?: HerokuPostgresRunner;
  /** Optional SQL query returning HerokuRow columns (must take `$1` = record id or slug). */
  selectRowSql?: string;
  /** Optional HTTP JSON fetcher for an authenticated Heroku export API. */
  fetchApiRecord?: (recordId: string) => Promise<HerokuRow>;
};

function normalizeTags(raw: HerokuRow["tags"]): string[] {
  if (Array.isArray(raw)) return raw.map((t) => String(t).trim()).filter(Boolean);
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeSlug(rawSlug: string): string {
  const cleaned = rawSlug.trim().replace(/^\/+/, "").replace(/\/+$/, "");
  return cleaned ? `/${cleaned}` : "/";
}

export class HerokuSourceAdapter implements SourceAdapter {
  readonly id = "source-heroku";
  readonly kind: "heroku_postgres" | "heroku_api";
  private readonly options: HerokuSourceOptions;

  constructor(options: HerokuSourceOptions) {
    this.options = options;
    this.kind = options.queryPostgres ? "heroku_postgres" : "heroku_api";
  }

  async extract(input: Record<string, unknown>): Promise<RawSourceRecord> {
    const recordId = String(input.recordId ?? input.slug ?? "").trim();
    if (!recordId) {
      throw new Error("HerokuSourceAdapter requires `recordId` or `slug`.");
    }

    let row: HerokuRow | undefined;
    if (this.options.queryPostgres) {
      const sql =
        this.options.selectRowSql ??
        "SELECT id, slug, title, body_html, summary, locale, tags, published_at, updated_at FROM pages WHERE id::text = $1 OR slug = $1 LIMIT 1";
      const rows = await this.options.queryPostgres(sql, [recordId]);
      row = rows[0];
    } else if (this.options.fetchApiRecord) {
      row = await this.options.fetchApiRecord(recordId);
    } else {
      throw new Error("HerokuSourceAdapter requires either `queryPostgres` or `fetchApiRecord`.");
    }

    if (!row) {
      throw new Error(`Heroku source record "${recordId}" was not found.`);
    }

    const slug = normalizeSlug(row.slug);
    const canonicalUrl = new URL(slug, this.options.legacyOrigin).toString();
    const cleanHtml = sanitizeHtmlFragment(row.body_html ?? "");

    return {
      sourceType: this.kind,
      sourceId: String(row.id),
      canonicalUrl,
      slug,
      title: row.title,
      locale: (row.locale ?? "en").trim(),
      summary: row.summary,
      html: cleanHtml,
      publishedAt: row.published_at,
      updatedAt: row.updated_at,
      rawTags: normalizeTags(row.tags),
      discoveredMediaUrls: (row.media_urls ?? []).map((m) => ({
        url: new URL(m.url, this.options.legacyOrigin).toString(),
        alt: m.alt,
        kind: m.kind ?? "image",
      })),
      discoveredLinks: [],
      provenance: {
        herokuRecordId: String(row.id),
        legacyOrigin: this.options.legacyOrigin,
        ...(row.extra ?? {}),
      },
    };
  }
}
