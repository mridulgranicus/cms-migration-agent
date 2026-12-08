import * as cheerio from "cheerio";

export type PageFeatures = {
  accordions: boolean;
  iframes: boolean;
  tables: boolean;
  carousels: boolean;
};

const ACCORDION_HINT =
  /accordion|panel-group|ui-accordion|collaps|expandable|toggle-panel|faq/i;
const CAROUSEL_HINT = /carousel|slideshow|swiper|slick|flexslider|ocflex/i;

/**
 * Deterministic feature detection (OC discovery_selector parity without LLM).
 */
export function detectPageFeatures(html: string): PageFeatures {
  const $ = cheerio.load(html);
  const accordions =
    $("details, summary, .accordion, .accordion-item, .panel-group, .ui-accordion").length > 0 ||
    $("[data-toggle='collapse'], [data-bs-toggle='collapse'], [aria-controls]").length > 0 ||
    $("[class]").toArray().some((el) => ACCORDION_HINT.test(String($(el).attr("class") ?? "")));

  const carousels =
    $(".carousel, .slideshow, [role='region']").length > 0 ||
    $("[class]").toArray().some((el) => CAROUSEL_HINT.test(String($(el).attr("class") ?? "")));

  return {
    accordions,
    iframes: $("iframe").length > 0,
    tables: $("table").length > 0,
    carousels,
  };
}

/**
 * Compact layout skeleton for specialist prompts / debugging.
 */
export function buildLayoutSkeleton(html: string, maxChars = 12_000): string {
  const $ = cheerio.load(html);
  $("script, style, noscript").remove();
  $("*").each((_, el) => {
    const node = $(el);
    const keep = ["id", "class", "role", "aria-expanded", "aria-controls", "data-toggle", "data-bs-toggle", "href", "src", "alt"];
    const attribs = { ...(el as unknown as { attribs?: Record<string, string> }).attribs };
    for (const key of Object.keys(attribs ?? {})) {
      if (!keep.includes(key) && !key.startsWith("aria-") && !key.startsWith("data-")) {
        node.removeAttr(key);
      }
    }
    const text = node.contents().filter((_, c) => (c as { type?: string }).type === "text");
    text.each((_, t) => {
      const raw = $(t).text();
      if (raw && raw.trim().length > 40) {
        $(t).replaceWith(`${raw.trim().slice(0, 24)}…`);
      }
    });
  });
  let out = $.root().html() ?? "";
  if (out.length > maxChars) out = `${out.slice(0, maxChars)}\n<!-- truncated -->`;
  return out;
}

/**
 * Best-effort main content hierarchy without LLM.
 */
export function proposeContentHierarchy(html: string): string[] | null {
  const $ = cheerio.load(html);
  const main = $("main, [role='main'], #main, #content, .main-content, .content, .description").first();
  if (!main.length) return null;
  const tokens: string[] = [];
  const el = main.get(0);
  if (!el) return null;
  const id = main.attr("id");
  const cls = (main.attr("class") ?? "").split(/\s+/).filter(Boolean)[0];
  if (id) tokens.push(`#${id}`);
  else if (cls) tokens.push(`.${cls}`);
  else tokens.push(main.prop("tagName")?.toLowerCase() ?? "main");
  return tokens;
}

export function selectHtmlByHierarchy(html: string, hierarchy: string[] | null | undefined): string {
  if (!hierarchy?.length) return html;
  const $ = cheerio.load(html);
  const selector = hierarchy.join(" ");
  const found = $(selector).first();
  if (!found.length) return html;
  return $.html(found) || html;
}
