import * as cheerio from "cheerio";
import type { ComponentBlock } from "@cms-migrator/core-ir";

import { extractKnownAccordionItems, type AccordionItemDraft } from "./accordions.js";
import { classifyTableHeuristic, extractTables, tableToDataRows } from "./tables.js";
import type { PageFeatures } from "./page-features.js";

function newId(prefix: string, n: number): string {
  return `${prefix}-${n}`;
}

/**
 * Map normalized HTML + optional accordion items into reusable IR component blocks
 * (Drupal SDC / Paragraphs oriented).
 */
export function mapHtmlToIrBlocks(options: {
  html: string;
  features?: PageFeatures;
  accordionItems?: AccordionItemDraft[];
}): { blocks: ComponentBlock[]; warnings: string[] } {
  const warnings: string[] = [];
  const blocks: ComponentBlock[] = [];
  let n = 1;

  const $ = cheerio.load(options.html);
  const accordionItems =
    options.accordionItems?.length
      ? options.accordionItems
      : options.features?.accordions
        ? extractKnownAccordionItems(options.html)
        : [];

  if (accordionItems.length) {
    blocks.push({
      id: newId("b", n++),
      type: "accordion_group",
      props: {
        items: accordionItems.map((it) => ({
          title: it.title,
          bodyHtml: it.bodyHtml,
        })),
      },
    });
    // Remove known accordion roots from remaining HTML so they aren't duplicated as rich_text
    $("details, .accordion, .panel-group, .ui-accordion").remove();
  }

  for (const tableHtml of extractTables($.root().html() ?? options.html)) {
    const verdict = classifyTableHeuristic(tableHtml);
    if (verdict.decorative && verdict.confidence >= 0.8 && verdict.suggestedRole === "heading") {
      const text = cheerio.load(tableHtml)("table").text().replace(/\s+/g, " ").trim();
      if (text) {
        const current = $("body").html() ?? $.root().html() ?? "";
        $.root().empty();
        $.root().append(`<h2>${text}</h2>${current}`);
      }
      warnings.push("decorative_table_converted_to_heading");
      continue;
    }
    if (!verdict.decorative) {
      const { headers, rows } = tableToDataRows(tableHtml);
      if (headers.length && rows.length) {
        blocks.push({
          id: newId("b", n++),
          type: "data_table",
          props: { headers, rows },
        });
        // strip this table from rich text stream
        $("table").each((_, el) => {
          if ($.html(el) === tableHtml) $(el).remove();
        });
      }
    }
  }

  // Hero: first h2 + optional following lead paragraph when at document start
  const firstH2 = $("h2").first();
  if (firstH2.length) {
    const heading = firstH2.text().replace(/\s+/g, " ").trim();
    const next = firstH2.next("p");
    const subheading = next.length ? next.text().replace(/\s+/g, " ").trim() : undefined;
    if (heading) {
      blocks.unshift({
        id: newId("b", n++),
        type: "hero",
        props: {
          heading,
          ...(subheading ? { subheading } : {}),
        },
      });
      firstH2.remove();
      if (next.length) next.remove();
    }
  }

  const remaining = ($("body").html() ?? $.root().html() ?? "").trim();
  if (remaining) {
    blocks.push({
      id: newId("b", n++),
      type: "rich_text",
      props: { html: remaining },
    });
  }

  if (!blocks.length) {
    blocks.push({
      id: newId("b", n++),
      type: "rich_text",
      props: { html: options.html || "<p></p>" },
    });
    warnings.push("fallback_single_rich_text");
  }

  return { blocks, warnings };
}
