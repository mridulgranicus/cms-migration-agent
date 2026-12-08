import { describe, expect, it } from "vitest";

import {
  EXECUTION_TOOL_NAMES,
  KNOWN_SKILL_NAMES,
  createComplexPageTools,
  createNoopSpecialistInvoker,
  detectPageFeatures,
  getMigrationSkillCatalog,
  mapHtmlToIrBlocks,
  normalizeHtmlDeterministic,
  proposeContentHierarchy,
  resetMigrationSkillCatalogForTests,
} from "@cms-migrator/flue-engine";

function mockHarness(files: Map<string, string>) {
  return {
    sandbox: {
      async readFile(path: string) {
        const v = files.get(path);
        if (v === undefined) throw new Error(`ENOENT: ${path}`);
        return v;
      },
      async writeFile(path: string, content: string) {
        files.set(path, content);
      },
    },
    prompt: async () => ({ text: "" }),
  };
}

function toolCtx(harness: ReturnType<typeof mockHarness>, data: Record<string, unknown> = {}) {
  return {
    toolCallId: "test-call",
    log: { info() {}, warn() {}, error() {}, debug() {} },
    data,
    harness,
  };
}

describe("complex page skill pack + interpretation", () => {
  it("loads CMS-agnostic skill markdown into the catalog and known skills", () => {
    resetMigrationSkillCatalogForTests();
    const catalog = getMigrationSkillCatalog();
    expect(catalog.has("page-region-discovery")).toBe(true);
    expect(catalog.has("semantic-html-normalizer")).toBe(true);
    expect(catalog.has("accordion-anatomy")).toBe(true);
    expect(catalog.has("table-classifier")).toBe(true);
    expect(catalog.has("link-optimizer")).toBe(true);
    expect(catalog.has("planner")).toBe(true);
    expect(catalog.has("executor")).toBe(true);

    expect(KNOWN_SKILL_NAMES.has("page-region-discovery")).toBe(true);
    expect(KNOWN_SKILL_NAMES.has("drupal-sdc-migration")).toBe(true);
    for (const name of [
      "discover_page_regions",
      "normalize_main_html",
      "propose_accordion_anatomy",
      "classify_decorative_tables",
      "optimize_link_labels",
      "map_html_to_ir_blocks",
    ]) {
      expect(EXECUTION_TOOL_NAMES).toContain(name);
    }
  });

  it("detects features and proposes main hierarchy without an LLM", () => {
    const html = `
      <html><body>
        <nav>Skip</nav>
        <main id="main" class="content">
          <h1>Services</h1>
          <details><summary>Fees</summary><p>$10</p></details>
          <table><tr><td>Only</td></tr></table>
          <iframe src="https://example.org/map"></iframe>
          <div class="carousel"><img src="/a.jpg" alt="A" /></div>
        </main>
      </body></html>
    `;
    const features = detectPageFeatures(html);
    expect(features.accordions).toBe(true);
    expect(features.tables).toBe(true);
    expect(features.iframes).toBe(true);
    expect(features.carousels).toBe(true);
    expect(proposeContentHierarchy(html)).toEqual(["#main"]);
  });

  it("normalizes HTML and maps details + rich text into IR blocks", () => {
    const raw = `
      <main>
        <h2>City Services</h2>
        <p>Welcome</p>
        <details open>
          <summary>Permits</summary>
          <p>Apply online.</p>
        </details>
        <div class="carousel"><img src="/hero.jpg" alt="City hall" /></div>
        <script>alert(1)</script>
      </main>
    `;
    const normalized = normalizeHtmlDeterministic(raw);
    expect(normalized.html).not.toContain("<script");
    expect(normalized.html).toContain("<details");
    expect(normalized.html).toContain('src="/hero.jpg"');

    const mapped = mapHtmlToIrBlocks({
      html: normalized.html,
      features: detectPageFeatures(normalized.html),
    });
    expect(mapped.blocks.some((b) => b.type === "accordion_group")).toBe(true);
    expect(mapped.blocks.some((b) => b.type === "hero" || b.type === "rich_text")).toBe(true);
  });

  it("runs interpretation tools with deterministic specialist fallback", async () => {
    const files = new Map<string, string>([
      [
        "/workspace/source/raw.json",
        JSON.stringify({
          title: "Parks",
          html: `<main id="content"><h2>Parks</h2><p>Open daily.</p><a href="/hours">click here</a><details><summary>Rules</summary><p>No littering.</p></details></main>`,
          rawTags: ["parks"],
        }),
      ],
    ]);
    const harness = mockHarness(files);
    const tools = createComplexPageTools({ specialist: createNoopSpecialistInvoker() });
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

    const discovery = (await byName.discover_page_regions!.run(
      toolCtx(harness) as never,
    )) as { output: { ok: boolean } };
    expect(discovery.output.ok).toBe(true);
    expect(files.has("/workspace/interpretation/discovery.json")).toBe(true);
    expect(files.has("/workspace/interpretation/scoped.html")).toBe(true);

    const normalize = (await byName.normalize_main_html!.run(
      toolCtx(harness) as never,
    )) as { output: { ok: boolean } };
    expect(normalize.output.ok).toBe(true);
    expect(files.get("/workspace/interpretation/body.html")).toContain("Parks");

    const accordion = (await byName.propose_accordion_anatomy!.run(
      toolCtx(harness) as never,
    )) as { output: { itemCount: number } };
    expect(accordion.output.itemCount).toBeGreaterThan(0);

    const links = (await byName.optimize_link_labels!.run(
      toolCtx(harness) as never,
    )) as { output: { editCount: number } };
    expect(links.output.editCount).toBeGreaterThan(0);
    expect(files.get("/workspace/interpretation/body.html")).not.toMatch(/click here/i);

    const mapped = (await byName.map_html_to_ir_blocks!.run(
      toolCtx(harness) as never,
    )) as { output: { blockCount: number } };
    expect(mapped.output.blockCount).toBeGreaterThan(0);
    const blocksFile = JSON.parse(files.get("/workspace/ir/blocks.json")!);
    expect(Array.isArray(blocksFile.blocks)).toBe(true);
  });
});
