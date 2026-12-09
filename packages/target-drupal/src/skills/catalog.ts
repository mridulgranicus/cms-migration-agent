import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineSkill, type SkillDefinition } from "@flue/runtime";

export type DrupalExportSkillMeta = {
  name: string;
  version?: string;
  description: string;
  modelHint: "orchestrator" | "general" | "code";
  body: string;
};

/** Drupal export skills catalog (OC author/validator equivalents + page-kind / media rules). */
export const DRUPAL_EXPORT_SKILL_NAMES = [
  "drupal-content-type-selector",
  "drupal-sdc-author",
  "drupal-ir-validator",
  "drupal-sdc-migration",
  "drupal-article-blog",
  "drupal-layout-paragraphs",
  "drupal-informational-page",
  "drupal-media-files-views",
  "drupal-unknown-content-type",
] as const;

export type DrupalExportSkillName = (typeof DRUPAL_EXPORT_SKILL_NAMES)[number];

function defaultSkillsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "../../skills");
}

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  if (!raw.startsWith("---")) {
    return { meta: {}, body: raw.trim() };
  }
  const end = raw.indexOf("\n---", 3);
  if (end < 0) return { meta: {}, body: raw.trim() };
  const fm = raw.slice(3, end).trim();
  const body = raw.slice(end + 4).trim();
  const meta: Record<string, string> = {};
  for (const line of fm.split("\n")) {
    const m = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    meta[m[1]!] = m[2]!.replace(/^["']|["']$/g, "").trim();
  }
  return { meta, body };
}

/**
 * Load Drupal export skill markdown (content-type selector, SDC author, IR validator, orchestrator).
 */
export function loadDrupalExportSkills(
  skillsDir: string = defaultSkillsDir(),
): Map<string, DrupalExportSkillMeta> {
  const out = new Map<string, DrupalExportSkillMeta>();
  let files: string[] = [];
  try {
    files = readdirSync(skillsDir).filter((f) => f.endsWith(".md"));
  } catch {
    return out;
  }
  for (const file of files.sort()) {
    const raw = readFileSync(join(skillsDir, file), "utf8");
    const { meta, body } = parseFrontmatter(raw);
    const name = meta.name || file.replace(/\.md$/, "");
    const hintRaw = (meta.modelHint || "general").toLowerCase();
    const modelHint: DrupalExportSkillMeta["modelHint"] =
      hintRaw === "code" || hintRaw === "orchestrator" ? hintRaw : "general";
    out.set(name, {
      name,
      version: meta.version,
      description: meta.description || name,
      modelHint,
      body,
    });
  }
  return out;
}

let cached: Map<string, DrupalExportSkillMeta> | null = null;

export function getDrupalExportSkillCatalog(): Map<string, DrupalExportSkillMeta> {
  if (!cached) cached = loadDrupalExportSkills();
  return cached;
}

export function resetDrupalExportSkillCatalogForTests(): void {
  cached = null;
}

export function createDrupalExportSkillDefinitions(
  catalog: Map<string, DrupalExportSkillMeta> = getDrupalExportSkillCatalog(),
): SkillDefinition[] {
  return [...catalog.values()].map((skill) =>
    defineSkill({
      name: skill.name,
      description: skill.description,
      instructions: skill.body,
      metadata: {
        version: skill.version ?? "1.0.0",
        modelHint: skill.modelHint,
        source: "cms-migrator-target-drupal",
      },
    }),
  );
}

export function knownDrupalExportSkillNames(
  catalog: Map<string, DrupalExportSkillMeta> = getDrupalExportSkillCatalog(),
): Set<string> {
  return new Set([...DRUPAL_EXPORT_SKILL_NAMES, ...catalog.keys()]);
}
