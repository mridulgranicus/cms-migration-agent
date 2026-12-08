import * as cheerio from "cheerio";

/**
 * Deterministic HTML cleanup used when the semantic-html-normalizer specialist
 * is unavailable. Preserves expandable chrome and images from carousels.
 */
export function normalizeHtmlDeterministic(html: string): { html: string; warnings: string[] } {
  const warnings: string[] = [];
  const $ = cheerio.load(html);

  $("script, style, noscript").remove();
  $("[onclick], [onload], [onerror]").each((_, el) => {
    for (const attr of Object.keys((el as unknown as { attribs?: Record<string, string> }).attribs ?? {})) {
      if (attr.toLowerCase().startsWith("on")) $(el).removeAttr(attr);
    }
  });

  // Unwrap carousel chrome but keep images
  $(".carousel, .slideshow, [class*='swiper'], [class*='slick']").each((_, el) => {
    const imgs = $(el)
      .find("img")
      .toArray()
      .map((img) => $.html(img))
      .filter(Boolean);
    if (imgs.length) {
      $(el).replaceWith(imgs.join("\n"));
      warnings.push("carousel_unwrapped_to_static_images");
    }
  });

  // Strip empty decorative nodes
  $("i, span, em, div").each((_, el) => {
    const node = $(el);
    const cls = node.attr("class") ?? "";
    if (/accordion|collapse|panel|details/i.test(cls)) return;
    if (!node.text().trim() && node.children().length === 0) node.remove();
  });

  // Drop page h1 from body fragment
  $("h1").first().remove();

  return { html: $("body").length ? $("body").html() ?? $.root().html() ?? "" : $.root().html() ?? "", warnings };
}

/**
 * Parse specialist MAIN_HTML / WARNINGS boundary format.
 */
export function parseMainHtmlBoundary(text: string): { html: string; warnings: string[] } {
  const htmlMatch = /<<<MAIN_HTML>>>\s*([\s\S]*?)\s*<<<WARNINGS>>>/i.exec(text);
  const warnMatch = /<<<WARNINGS>>>\s*([\s\S]*)$/i.exec(text);
  let warnings: string[] = [];
  if (warnMatch?.[1]) {
    try {
      const parsed = JSON.parse(warnMatch[1].trim());
      if (Array.isArray(parsed)) warnings = parsed.map(String);
    } catch {
      warnings = ["warnings_parse_failed"];
    }
  }
  const html = htmlMatch?.[1]?.trim() ?? text.trim();
  return { html, warnings };
}
