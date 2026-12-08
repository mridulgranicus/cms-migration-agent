import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineSkill, type SkillDefinition } from "@flue/runtime";

export type MigrationSkillMeta = {
  name: string;
  version?: string;
  description: string;
  modelHint: "orchestrator" | "general" | "code";
  body: string;
};

export const COMPLEX_PAGE_SKILL_NAMES = [
  "page-region-discovery",
  "semantic-html-normalizer",
  "accordion-anatomy",
  "table-classifier",
  "link-optimizer",
  "planner",
  "executor",
] as const;

export type ComplexPageSkillName = (typeof COMPLEX_PAGE_SKILL_NAMES)[number];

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
 * Load migration skill markdown files from disk (OC-inspired, CMS-agnostic).
 */
export function loadMigrationSkills(
  skillsDir: string = defaultSkillsDir(),
): Map<string, MigrationSkillMeta> {
  const out = new Map<string, MigrationSkillMeta>();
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
    const modelHint: MigrationSkillMeta["modelHint"] =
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

let cached: Map<string, MigrationSkillMeta> | null = null;

export function getMigrationSkillCatalog(): Map<string, MigrationSkillMeta> {
  if (!cached) cached = loadMigrationSkills();
  return cached;
}

export function resetMigrationSkillCatalogForTests(): void {
  cached = null;
}

/** FLUE `defineSkill` registrations for `useSkill`. */
export function createMigrationSkillDefinitions(
  catalog: Map<string, MigrationSkillMeta> = getMigrationSkillCatalog(),
): SkillDefinition[] {
  return [...catalog.values()].map((skill) =>
    defineSkill({
      name: skill.name,
      description: skill.description,
      instructions: skill.body,
      metadata: {
        version: skill.version ?? "1.0.0",
        modelHint: skill.modelHint,
        source: "cms-migrator-skills",
      },
    }),
  );
}

export function knownMigrationSkillNames(
  catalog: Map<string, MigrationSkillMeta> = getMigrationSkillCatalog(),
): Set<string> {
  return new Set(["planner", "executor", "drupal-sdc-migration", ...catalog.keys()]);
}
