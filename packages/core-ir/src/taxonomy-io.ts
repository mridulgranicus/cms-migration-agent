import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { parse as parseYaml } from "yaml";
import * as v from "valibot";

import {
  EMPTY_TAXONOMY_REGISTRY,
  TaxonomyRegistrySchema,
  mergeTaxonomyRegistries,
  type TaxonomyRegistry,
} from "./taxonomy.js";

export class TaxonomyManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaxonomyManifestError";
  }
}

export const DEFAULT_TAXONOMY_MANIFEST_CANDIDATES = [
  "taxonomy.yaml",
  "taxonomy.yml",
  "taxonomy.json",
  "config/taxonomy.yaml",
  "config/taxonomy.yml",
  "config/taxonomy.json",
] as const;

/**
 * Parse and validate a TaxonomyRegistry from a plain object (already decoded JSON/YAML).
 */
export function parseTaxonomyRegistry(raw: unknown): TaxonomyRegistry {
  const result = v.safeParse(TaxonomyRegistrySchema, raw);
  if (!result.success) {
    const detail = result.issues.map((i) => i.message).join("; ") || "invalid shape";
    throw new TaxonomyManifestError(`Taxonomy registry validation failed: ${detail}`);
  }
  return result.output;
}

/**
 * Parse YAML or JSON taxonomy manifest text into a validated TaxonomyRegistry.
 */
export function parseTaxonomyRegistryText(
  text: string,
  format: "yaml" | "json" | "auto" = "auto",
): TaxonomyRegistry {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new TaxonomyManifestError("Taxonomy manifest is empty.");
  }

  const resolved =
    format === "auto"
      ? trimmed.startsWith("{") || trimmed.startsWith("[")
        ? "json"
        : "yaml"
      : format;

  let decoded: unknown;
  try {
    decoded = resolved === "json" ? JSON.parse(trimmed) : parseYaml(trimmed);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new TaxonomyManifestError(`Failed to parse taxonomy ${resolved}: ${reason}`);
  }

  return parseTaxonomyRegistry(decoded);
}

function formatFromPath(filePath: string): "yaml" | "json" | "auto" {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".json") return "json";
  if (ext === ".yaml" || ext === ".yml") return "yaml";
  return "auto";
}

/**
 * Load an optional taxonomy manifest from disk. Returns null when the path is
 * unset/blank so callers can treat the file as truly optional.
 */
export async function loadTaxonomyRegistryFromFile(
  filePath: string | undefined | null,
): Promise<TaxonomyRegistry | null> {
  const trimmed = filePath?.trim();
  if (!trimmed) return null;
  let text: string;
  try {
    text = await readFile(trimmed, "utf8");
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new TaxonomyManifestError(`Unable to read taxonomy file "${trimmed}": ${reason}`);
  }
  return parseTaxonomyRegistryText(text, formatFromPath(trimmed));
}

/**
 * Resolve the effective taxonomy registry from an optional inline registry and/or
 * optional YAML/JSON file. File is the controlled base; inline overlays it.
 * When neither is provided, returns an empty registry.
 */
export async function resolveTaxonomyRegistry(options: {
  taxonomyRegistry?: TaxonomyRegistry;
  taxonomyFilePath?: string;
}): Promise<TaxonomyRegistry> {
  const fromFile = await loadTaxonomyRegistryFromFile(options.taxonomyFilePath ?? null);
  if (fromFile && options.taxonomyRegistry) {
    return mergeTaxonomyRegistries(fromFile, options.taxonomyRegistry);
  }
  if (fromFile) return fromFile;
  if (options.taxonomyRegistry) return options.taxonomyRegistry;
  return EMPTY_TAXONOMY_REGISTRY;
}
