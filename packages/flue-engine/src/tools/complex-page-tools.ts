import { defineTool, type FlueHarness, type ToolDefinition } from "@flue/runtime";
import * as v from "valibot";

import {
  extractAccordionByAnatomy,
  extractKnownAccordionItems,
} from "../interpretation/accordions.js";
import { mapHtmlToIrBlocks } from "../interpretation/html-to-ir.js";
import {
  normalizeHtmlDeterministic,
  parseMainHtmlBoundary,
} from "../interpretation/normalize-html.js";
import {
  buildLayoutSkeleton,
  detectPageFeatures,
  proposeContentHierarchy,
  selectHtmlByHierarchy,
} from "../interpretation/page-features.js";
import { classifyTableHeuristic, extractTables } from "../interpretation/tables.js";
import {
  createHarnessSpecialistInvoker,
  createNoopSpecialistInvoker,
  type SpecialistInvoker,
} from "../specialists/invoke.js";

async function readSourceHtml(
  harness: FlueHarness,
  htmlFile?: string,
): Promise<{ html: string; sourceFile: string; meta?: Record<string, unknown> }> {
  const sourceFile = htmlFile?.trim() || "/workspace/source/raw.json";
  const raw = await harness.sandbox.readFile(sourceFile);
  if (sourceFile.endsWith(".json")) {
    const parsed = JSON.parse(raw) as { html?: string; title?: string; rawTags?: string[] };
    return {
      html: String(parsed.html ?? ""),
      sourceFile,
      meta: { title: parsed.title, rawTags: parsed.rawTags },
    };
  }
  return { html: raw, sourceFile };
}

/**
 * Complex-page interpretation tools ported from OC migration specialists,
 * generalized for Canonical IR + reusable Drupal SDC/Paragraphs.
 */
export function createComplexPageTools(options?: {
  specialist?: SpecialistInvoker;
}): ToolDefinition[] {
  const resolveInvoker = (harness: FlueHarness): SpecialistInvoker =>
    options?.specialist ?? createHarnessSpecialistInvoker(harness);

  const discoverPageRegions = defineTool({
    name: "discover_page_regions",
    description:
      "Interpret page layout (OC discovery_selector → generic). Proposes main content hierarchy and flags accordions/tables/iframes/carousels. Writes `/workspace/interpretation/discovery.json`.",
    harness: true,
    input: v.object({
      htmlFile: v.optional(v.string()),
      sourceUrl: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const { html, meta } = await readSourceHtml(harness, data.htmlFile);
      const skeleton = buildLayoutSkeleton(html);
      const features = detectPageFeatures(html);
      const heuristicHierarchy = proposeContentHierarchy(html);

      const invoker = resolveInvoker(harness);
      const specialist = await invoker({
        skillName: "page-region-discovery",
        expectJson: true,
        userPayload: `<<<META>>>\n${JSON.stringify({
          source_url: data.sourceUrl ?? null,
          truncated: false,
          title: meta?.title,
        })}\n<<<SKELETON>>>\n${skeleton}`,
      });

      let contentHierarchy = heuristicHierarchy;
      let rationale = "deterministic_landmarks";
      let warnings: string[] = [];
      if (specialist.ok && specialist.json && typeof specialist.json === "object") {
        const j = specialist.json as {
          content_hierarchy?: string[] | null;
          rationale?: string;
          detected_features?: Partial<typeof features>;
          warnings?: string[];
        };
        if (Array.isArray(j.content_hierarchy) && j.content_hierarchy.length) {
          contentHierarchy = j.content_hierarchy;
        }
        if (j.rationale) rationale = j.rationale;
        if (j.detected_features) {
          Object.assign(features, {
            accordions: Boolean(j.detected_features.accordions ?? features.accordions),
            iframes: Boolean(j.detected_features.iframes ?? features.iframes),
            tables: Boolean(j.detected_features.tables ?? features.tables),
            carousels: Boolean(j.detected_features.carousels ?? features.carousels),
          });
        }
        warnings = Array.isArray(j.warnings) ? j.warnings.map(String) : [];
      } else if (specialist.error && specialist.error !== "specialist_disabled") {
        warnings.push(`specialist_fallback:${specialist.error}`);
      }

      const payload = {
        content_hierarchy: contentHierarchy,
        rationale,
        detected_features: features,
        warnings,
        specialistUsed: specialist.ok,
      };
      await harness.sandbox.writeFile(
        "/workspace/interpretation/discovery.json",
        JSON.stringify(payload, null, 2),
      );
      const scoped = selectHtmlByHierarchy(html, contentHierarchy);
      await harness.sandbox.writeFile("/workspace/interpretation/scoped.html", scoped);

      return {
        output: {
          ok: true,
          file: "/workspace/interpretation/discovery.json",
          scopedHtmlFile: "/workspace/interpretation/scoped.html",
          ...payload,
        },
      };
    },
  });

  const normalizeMainHtml = defineTool({
    name: "normalize_main_html",
    description:
      "Semantic HTML normalizer (OC main_content_html → generic). Preserves expandables; unwraps carousels to images. Writes `/workspace/interpretation/body.html`.",
    harness: true,
    input: v.object({
      htmlFile: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      let htmlFile = data.htmlFile?.trim();
      if (!htmlFile) {
        try {
          await harness.sandbox.readFile("/workspace/interpretation/scoped.html");
          htmlFile = "/workspace/interpretation/scoped.html";
        } catch {
          htmlFile = undefined;
        }
      }
      const { html } = await readSourceHtml(harness, htmlFile);
      const invoker = resolveInvoker(harness);
      const specialist = await invoker({
        skillName: "semantic-html-normalizer",
        userPayload: `<<<META>>>\n{}\n<<<SOURCE_HTML>>>\n${html}`,
      });

      let normalized = normalizeHtmlDeterministic(html);
      if (specialist.ok && specialist.text) {
        normalized = parseMainHtmlBoundary(specialist.text);
      } else if (specialist.error && specialist.error !== "specialist_disabled") {
        normalized.warnings.push(`specialist_fallback:${specialist.error}`);
      }

      await harness.sandbox.writeFile("/workspace/interpretation/body.html", normalized.html);
      await harness.sandbox.writeFile(
        "/workspace/interpretation/normalize-warnings.json",
        JSON.stringify(normalized.warnings, null, 2),
      );
      return {
        output: {
          ok: true,
          file: "/workspace/interpretation/body.html",
          warnings: normalized.warnings,
          specialistUsed: specialist.ok,
        },
      };
    },
  });

  const proposeAccordionAnatomy = defineTool({
    name: "propose_accordion_anatomy",
    description:
      "Propose CSS anatomy for house-style expandables (OC accordion skill → generic) and extract IR accordion items. Writes `/workspace/interpretation/accordion.json`.",
    harness: true,
    input: v.object({
      htmlFile: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const htmlFile = data.htmlFile?.trim() || "/workspace/interpretation/body.html";
      let html: string;
      try {
        html = await harness.sandbox.readFile(htmlFile);
      } catch {
        html = (await readSourceHtml(harness)).html;
      }

      const known = extractKnownAccordionItems(html);
      const invoker = resolveInvoker(harness);
      const specialist = await invoker({
        skillName: "accordion-anatomy",
        expectJson: true,
        userPayload: `<<<META>>>\n${JSON.stringify({ group_ids: ["ag-1"] })}\n<<<PROBE_HTML>>>\n${html.slice(0, 14_000)}`,
      });

      let items = known;
      const warnings: string[] = [];
      if (specialist.ok && specialist.json && typeof specialist.json === "object") {
        const groups = (specialist.json as { groups?: unknown }).groups;
        if (Array.isArray(groups)) {
          for (const g of groups) {
            if (!g || typeof g !== "object") continue;
            const row = g as {
              is_accordion?: boolean;
              panel?: string;
              title?: string;
              body?: string;
              container?: string;
            };
            if (row.is_accordion && row.panel && row.title && row.body) {
              items = [
                ...items,
                ...extractAccordionByAnatomy(html, {
                  panel: row.panel,
                  title: row.title,
                  body: row.body,
                  ...(row.container ? { container: row.container } : {}),
                }),
              ];
            }
          }
        }
      } else if (specialist.error && specialist.error !== "specialist_disabled") {
        warnings.push(`specialist_fallback:${specialist.error}`);
      }

      const payload = { items, warnings, knownCount: known.length, specialistUsed: specialist.ok };
      await harness.sandbox.writeFile(
        "/workspace/interpretation/accordion.json",
        JSON.stringify(payload, null, 2),
      );
      return { output: { ok: true, file: "/workspace/interpretation/accordion.json", itemCount: items.length, ...payload } };
    },
  });

  const classifyDecorativeTables = defineTool({
    name: "classify_decorative_tables",
    description:
      "Classify tables as decorative vs data (OC decorative_table → generic). Writes `/workspace/interpretation/tables.json`.",
    harness: true,
    input: v.object({
      htmlFile: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const htmlFile = data.htmlFile?.trim() || "/workspace/interpretation/body.html";
      let html: string;
      try {
        html = await harness.sandbox.readFile(htmlFile);
      } catch {
        html = (await readSourceHtml(harness)).html;
      }

      const tables = extractTables(html);
      const invoker = resolveInvoker(harness);
      const results = [];
      for (let i = 0; i < tables.length; i++) {
        const tableHtml = tables[i]!;
        let verdict = classifyTableHeuristic(tableHtml);
        const specialist = await invoker({
          skillName: "table-classifier",
          expectJson: true,
          userPayload: `<<<META>>>\n${JSON.stringify({ table_index: i + 1, table_count: tables.length })}\n<<<TABLE_HTML>>>\n${tableHtml.slice(0, 8000)}`,
        });
        if (specialist.ok && specialist.json && typeof specialist.json === "object") {
          const j = specialist.json as {
            decorative?: boolean;
            confidence?: number;
            suggested_role?: string;
            warnings?: string[];
          };
          verdict = {
            decorative: Boolean(j.decorative),
            confidence: typeof j.confidence === "number" ? j.confidence : verdict.confidence,
            suggestedRole:
              j.suggested_role === "heading" ||
              j.suggested_role === "layout" ||
              j.suggested_role === "data" ||
              j.suggested_role === "unknown"
                ? j.suggested_role
                : verdict.suggestedRole,
            warnings: Array.isArray(j.warnings) ? j.warnings.map(String) : verdict.warnings,
          };
        }
        results.push({ index: i, ...verdict, preview: tableHtml.slice(0, 200) });
      }

      await harness.sandbox.writeFile(
        "/workspace/interpretation/tables.json",
        JSON.stringify({ tables: results }, null, 2),
      );
      return {
        output: {
          ok: true,
          file: "/workspace/interpretation/tables.json",
          tableCount: results.length,
          decorativeCount: results.filter((t) => t.decorative && t.confidence >= 0.8).length,
        },
      };
    },
  });

  const optimizeLinkLabels = defineTool({
    name: "optimize_link_labels",
    description:
      "Improve weak anchor text (OC link_optimizer → generic). Patches `/workspace/interpretation/body.html` in place.",
    harness: true,
    input: v.object({
      htmlFile: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const htmlFile = data.htmlFile?.trim() || "/workspace/interpretation/body.html";
      let html = await harness.sandbox.readFile(htmlFile);
      const cheerio = await import("cheerio");
      const $ = cheerio.load(html);
      const links: Array<{ id: string; href: string; current_text: string; context: string; reason: string }> = [];
      $("a[href]").each((idx, el) => {
        const a = $(el);
        const text = a.text().replace(/\s+/g, " ").trim();
        const href = a.attr("href") ?? "";
        const reason =
          !text ? "empty" : /^(click here|here|read more|more|link)$/i.test(text) ? "generic" : /^https?:\/\//i.test(text) ? "url_as_text" : "";
        if (!reason) return;
        const id = `a-${idx}`;
        a.attr("data-cm-link-id", id);
        links.push({
          id,
          href,
          current_text: text,
          context: a.parent().text().replace(/\s+/g, " ").trim().slice(0, 240),
          reason,
        });
      });

      const invoker = resolveInvoker(harness);
      const specialist = await invoker({
        skillName: "link-optimizer",
        expectJson: true,
        userPayload: JSON.stringify({ links }),
      });

      let edits: Array<{ id: string; text: string }> = [];
      if (specialist.ok && specialist.json && typeof specialist.json === "object") {
        const raw = (specialist.json as { edits?: unknown }).edits;
        if (Array.isArray(raw)) {
          edits = raw
            .filter((e): e is { id: string; text: string } => !!e && typeof e === "object" && typeof (e as { id?: unknown }).id === "string" && typeof (e as { text?: unknown }).text === "string")
            .map((e) => ({ id: e.id, text: e.text }));
        }
      } else {
        // Deterministic fallback: derive from last URL segment
        edits = links.map((l) => {
          try {
            const u = new URL(l.href, "https://example.invalid");
            const seg = u.pathname.split("/").filter(Boolean).pop() ?? "details";
            return { id: l.id, text: seg.replace(/[-_]/g, " ").replace(/\.\w+$/, "") };
          } catch {
            return { id: l.id, text: "Learn more" };
          }
        });
      }

      for (const edit of edits) {
        $(`a[data-cm-link-id="${edit.id}"]`).text(edit.text).removeAttr("data-cm-link-id");
      }
      $("a[data-cm-link-id]").removeAttr("data-cm-link-id");
      html = $("body").html() ?? $.root().html() ?? html;
      await harness.sandbox.writeFile(htmlFile, html);
      await harness.sandbox.writeFile(
        "/workspace/interpretation/link-edits.json",
        JSON.stringify({ edits }, null, 2),
      );
      return {
        output: {
          ok: true,
          file: htmlFile,
          editCount: edits.length,
          candidateCount: links.length,
          specialistUsed: specialist.ok,
        },
      };
    },
  });

  const mapHtmlToIrBlocksTool = defineTool({
    name: "map_html_to_ir_blocks",
    description:
      "Map normalized HTML (+ accordion extractions) into reusable IR component blocks for Drupal SDC/Paragraphs. Writes `/workspace/ir/blocks.json`.",
    harness: true,
    input: v.object({
      htmlFile: v.optional(v.string()),
      accordionFile: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const htmlFile = data.htmlFile?.trim() || "/workspace/interpretation/body.html";
      let html: string;
      try {
        html = await harness.sandbox.readFile(htmlFile);
      } catch {
        html = (await readSourceHtml(harness)).html;
      }

      let accordionItems = undefined;
      try {
        const raw = await harness.sandbox.readFile(
          data.accordionFile?.trim() || "/workspace/interpretation/accordion.json",
        );
        const parsed = JSON.parse(raw) as { items?: Array<{ title: string; bodyHtml: string }> };
        if (Array.isArray(parsed.items)) accordionItems = parsed.items;
      } catch {
        // optional
      }

      let features = detectPageFeatures(html);
      try {
        const disc = JSON.parse(
          await harness.sandbox.readFile("/workspace/interpretation/discovery.json"),
        ) as { detected_features?: typeof features };
        if (disc.detected_features) features = { ...features, ...disc.detected_features };
      } catch {
        // optional
      }

      const mapped = mapHtmlToIrBlocks({ html, features, accordionItems });
      await harness.sandbox.writeFile(
        "/workspace/ir/blocks.json",
        JSON.stringify({ blocks: mapped.blocks, warnings: mapped.warnings }, null, 2),
      );
      return {
        output: {
          ok: true,
          file: "/workspace/ir/blocks.json",
          blockCount: mapped.blocks.length,
          blockTypes: mapped.blocks.map((b) => b.type),
          warnings: mapped.warnings,
        },
      };
    },
  });

  return [
    discoverPageRegions,
    normalizeMainHtml,
    proposeAccordionAnatomy,
    classifyDecorativeTables,
    optimizeLinkLabels,
    mapHtmlToIrBlocksTool,
  ];
}

/** @internal testing helper */
export { createNoopSpecialistInvoker };
