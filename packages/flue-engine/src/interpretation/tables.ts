import * as cheerio from "cheerio";

export type TableClassification = {
  decorative: boolean;
  confidence: number;
  suggestedRole: "data" | "heading" | "layout" | "unknown";
  warnings: string[];
};

/**
 * Deterministic decorative-vs-data heuristic (OC decorative_table parity).
 */
export function classifyTableHeuristic(tableHtml: string): TableClassification {
  const $ = cheerio.load(tableHtml);
  const table = $("table").first();
  if (!table.length) {
    return {
      decorative: false,
      confidence: 0,
      suggestedRole: "unknown",
      warnings: ["no_table_element"],
    };
  }

  const rows = table.find("tr");
  const cells = table.find("td, th");
  const text = table.text().replace(/\s+/g, " ").trim();
  const colCounts = rows
    .toArray()
    .map((r) => $(r).find("td, th").length)
    .filter((n) => n > 0);
  const maxCols = colCounts.length ? Math.max(...colCounts) : 0;

  if (rows.length <= 1 && maxCols <= 1 && text.length > 0 && text.length < 120) {
    return {
      decorative: true,
      confidence: 0.9,
      suggestedRole: "heading",
      warnings: [],
    };
  }

  if (maxCols >= 2 && rows.length >= 2) {
    return {
      decorative: false,
      confidence: 0.95,
      suggestedRole: "data",
      warnings: [],
    };
  }

  return {
    decorative: false,
    confidence: 0.4,
    suggestedRole: "unknown",
    warnings: ["ambiguous_table_kept_as_data"],
  };
}

export function extractTables(html: string): string[] {
  const $ = cheerio.load(html);
  return $("table")
    .toArray()
    .map((el) => $.html(el) || "")
    .filter(Boolean);
}

export function tableToDataRows(tableHtml: string): { headers: string[]; rows: string[][] } {
  const $ = cheerio.load(tableHtml);
  const table = $("table").first();
  const headers = table
    .find("thead th, tr:first-child th")
    .toArray()
    .map((el) => $(el).text().replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const bodyRows = table.find("tbody tr").length
    ? table.find("tbody tr")
    : table.find("tr").slice(headers.length ? 1 : 0);

  const rows = bodyRows.toArray().map((r) =>
    $(r)
      .find("td, th")
      .toArray()
      .map((c) => $(c).text().replace(/\s+/g, " ").trim()),
  );

  if (!headers.length && rows[0]) {
    return { headers: rows[0].map((_, i) => `Column ${i + 1}`), rows: rows.slice(1) };
  }
  return { headers, rows };
}
