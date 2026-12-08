import * as cheerio from "cheerio";

export type AccordionItemDraft = {
  title: string;
  bodyHtml: string;
};

/**
 * Extract accordion items from known widget shapes (details, Bootstrap, panel-group).
 * House-style widgets still need the accordion-anatomy specialist.
 */
export function extractKnownAccordionItems(html: string): AccordionItemDraft[] {
  const $ = cheerio.load(html);
  const items: AccordionItemDraft[] = [];

  $("details").each((_, el) => {
    const title = $(el).children("summary").first().text().replace(/\s+/g, " ").trim() || "Section";
    const clone = $(el).clone();
    clone.children("summary").remove();
    const bodyHtml = clone.html()?.trim() || `<p>${clone.text().trim()}</p>`;
    if (bodyHtml) items.push({ title, bodyHtml });
  });

  $(".accordion-item, .panel").each((_, el) => {
    const title =
      $(el).find(".accordion-button, .accordion-header, .panel-title, .panel-heading").first().text()
        .replace(/\s+/g, " ")
        .trim() ||
      $(el).find("h2, h3, h4, a").first().text().replace(/\s+/g, " ").trim() ||
      "Section";
    const body =
      $(el).find(".accordion-body, .panel-body, .panel-collapse").first().html()?.trim() ||
      "";
    if (body) items.push({ title, bodyHtml: body });
  });

  // Deduplicate by title+body prefix
  const seen = new Set<string>();
  return items.filter((it) => {
    const key = `${it.title}::${it.bodyHtml.slice(0, 80)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Apply specialist anatomy: extract panels via CSS selectors from source HTML.
 */
export function extractAccordionByAnatomy(
  html: string,
  anatomy: {
    container?: string;
    panel: string;
    title: string;
    body: string;
  },
): AccordionItemDraft[] {
  const $ = cheerio.load(html);
  const root = anatomy.container ? $(anatomy.container).first() : $.root();
  const scope = root.length ? root : $.root();
  const items: AccordionItemDraft[] = [];

  scope.find(anatomy.panel).each((_, el) => {
    const panel = $(el);
    const titleEl = panel.find(anatomy.title).first().length
      ? panel.find(anatomy.title).first()
      : panel.is(anatomy.title)
        ? panel
        : panel;
    const title = titleEl.text().replace(/\s+/g, " ").trim() || "Section";

    let bodyHtml = panel.find(anatomy.body).first().html()?.trim() || "";
    if (!bodyHtml) {
      const next = panel.next(anatomy.body);
      bodyHtml = next.html()?.trim() || "";
    }
    if (bodyHtml) items.push({ title, bodyHtml });
  });

  return items;
}
