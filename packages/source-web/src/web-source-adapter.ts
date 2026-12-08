import * as cheerio from "cheerio";

import type { RawSourceRecord, SourceAdapter } from "@cms-migrator/core-ir";
import { safeFetch, type SafeFetchOptions } from "./safe-fetch.js";

const DANGEROUS_URI_RE = /^\s*(javascript|vbscript|data\s*:\s*text\/html)/i;

/** Strips active/executable HTML so scraped pages cannot inject scripts into the target CMS. */
export function sanitizeHtmlFragment(rawHtml: string): string {
  const $ = cheerio.load(rawHtml || "", undefined, false);
  $("script, style, object, embed, applet, form, base, iframe[srcdoc]").remove();
  $("*").each((_, el) => {
    if (!("attribs" in el) || !el.attribs) return;
    for (const [attr, val] of Object.entries({ ...el.attribs })) {
      const lower = attr.toLowerCase();
      if (lower.startsWith("on") || lower === "srcdoc" || lower === "style") {
        $(el).removeAttr(attr);
        continue;
      }
      if ((lower === "href" || lower === "src" || lower === "action") && DANGEROUS_URI_RE.test(val)) {
        $(el).removeAttr(attr);
      }
    }
  });
  return $.html().trim();
}

function slugFromUrl(url: URL): string {
  const cleaned = url.pathname.replace(/\/+$/, "").replace(/^\/+/, "");
  return cleaned ? `/${cleaned}` : "/";
}

export class WebScrapeSourceAdapter implements SourceAdapter {
  readonly id = "source-web";
  readonly kind = "web_scrape" as const;
  private readonly fetchDefaults: Omit<SafeFetchOptions, "allowedRootDomains"> & {
    allowedRootDomains: readonly string[];
  };

  constructor(options: SafeFetchOptions) {
    this.fetchDefaults = options;
  }

  async extract(input: Record<string, unknown>): Promise<RawSourceRecord> {
    const url = String(input.url ?? "").trim();
    const contentSelector = typeof input.contentSelector === "string" ? input.contentSelector.trim() : "";

    const res = await safeFetch(url, this.fetchDefaults);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Web scrape received HTTP ${res.status} for ${res.finalUrl}`);
    }
    const rawHtml = new TextDecoder("utf-8").decode(res.body);
    return extractRawRecordFromHtml(rawHtml, res.finalUrl, contentSelector || undefined);
  }
}

export function extractRawRecordFromHtml(
  rawHtml: string,
  canonicalUrl: string,
  contentSelector?: string,
): RawSourceRecord {
  const parsedUrl = new URL(canonicalUrl);
  const $ = cheerio.load(rawHtml);

  const title =
    $("meta[property='og:title']").attr("content")?.trim() ||
    $("h1").first().text().trim() ||
    $("title").text().trim() ||
    "Untitled Page";

  const summary =
    $("meta[name='description']").attr("content")?.trim() ||
    $("meta[property='og:description']").attr("content")?.trim() ||
    undefined;

  const locale = ($("html").attr("lang") || "en").trim();

  const rawTags = new Set<string>();
  const keywords = $("meta[name='keywords']").attr("content") ?? "";
  for (const kw of keywords.split(",")) {
    const t = kw.trim();
    if (t) rawTags.add(t);
  }
  $("meta[property='article:tag']").each((_, el) => {
    const t = $(el).attr("content")?.trim();
    if (t) rawTags.add(t);
  });

  const container =
    (contentSelector && $(contentSelector).length > 0 ? $(contentSelector).first() : null) ??
    ($("main").length > 0 ? $("main").first() : null) ??
    ($("article").length > 0 ? $("article").first() : null) ??
    $("body");

  const discoveredMediaUrls: RawSourceRecord["discoveredMediaUrls"] = [];
  const discoveredLinks: RawSourceRecord["discoveredLinks"] = [];

  container.find("img[src]").each((_, el) => {
    const src = $(el).attr("src")?.trim();
    if (!src) return;
    try {
      discoveredMediaUrls.push({
        url: new URL(src, parsedUrl).toString(),
        alt: $(el).attr("alt")?.trim() || undefined,
        kind: "image",
      });
    } catch {
      /* ignore malformed URL */
    }
  });

  container.find("a[href]").each((_, el) => {
    const href = $(el).attr("href")?.trim();
    if (!href || DANGEROUS_URI_RE.test(href) || href.startsWith("#")) return;
    try {
      const resolved = new URL(href, parsedUrl);
      const label = $(el).text().trim() || resolved.pathname;
      const isDoc = /\.(pdf|docx?|xlsx?|pptx?|csv)$/i.test(resolved.pathname);
      if (isDoc) {
        discoveredMediaUrls.push({ url: resolved.toString(), alt: label, kind: "document" });
      }
      discoveredLinks.push({
        href: resolved.toString(),
        label,
        internal: resolved.hostname === parsedUrl.hostname,
      });
    } catch {
      /* ignore malformed URL */
    }
  });

  const cleanHtml = sanitizeHtmlFragment(container.html() ?? "");

  return {
    sourceType: "web_scrape",
    sourceId: parsedUrl.toString(),
    canonicalUrl: parsedUrl.toString(),
    slug: slugFromUrl(parsedUrl),
    title,
    locale,
    summary,
    html: cleanHtml,
    rawTags: [...rawTags],
    discoveredMediaUrls,
    discoveredLinks,
  };
}
