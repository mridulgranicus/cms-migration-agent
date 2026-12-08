import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import * as v from "valibot";

import {
  ModelProviderConfigError,
  ModelsFileConfigSchema,
  type ModelsFileConfig,
} from "./types.js";

export const DEFAULT_MODELS_CONFIG_CANDIDATES = [
  "config/models.local.yaml",
  "config/models.local.yml",
  "config/models.local.json",
  "config/models.yaml",
  "config/models.yml",
  "config/models.json",
] as const;

/**
 * Expand `${VAR}` and `${VAR:-default}` placeholders using the given env.
 */
export function interpolateEnvString(
  value: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return value.replace(/\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/gi, (_match, name: string, fallback?: string) => {
    const raw = env[name];
    if (raw !== undefined && raw !== "") return raw;
    if (fallback !== undefined) return fallback;
    return "";
  });
}

function interpolateDeep(value: unknown, env: NodeJS.ProcessEnv): unknown {
  if (typeof value === "string") return interpolateEnvString(value, env);
  if (Array.isArray(value)) return value.map((item) => interpolateDeep(item, env));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = interpolateDeep(v, env);
    }
    return out;
  }
  return value;
}

function formatFromPath(filePath: string): "yaml" | "json" {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".json")) return "json";
  return "yaml";
}

/**
 * Parse + validate a models config document (YAML/JSON object).
 */
export function parseModelsFileConfig(
  raw: unknown,
  env: NodeJS.ProcessEnv = process.env,
): ModelsFileConfig {
  const interpolated = interpolateDeep(raw, env);
  const result = v.safeParse(ModelsFileConfigSchema, interpolated);
  if (!result.success) {
    const detail = result.issues.map((i) => i.message).join("; ") || "invalid shape";
    throw new ModelProviderConfigError(`models config validation failed: ${detail}`);
  }

  const roles = result.output.roles;
  for (const [role, specifier] of Object.entries(roles)) {
    if (!specifier || !specifier.includes("/")) {
      throw new ModelProviderConfigError(
        `roles.${role} must be a FLUE specifier "provider/model-id" (got "${String(specifier)}").`,
      );
    }
  }

  for (const entry of result.output.providers) {
    if (entry.type === "openai-compatible" && "baseUrl" in entry) {
      if (!String(entry.baseUrl ?? "").trim()) {
        throw new ModelProviderConfigError(
          `openai-compatible provider "${entry.id}" has an empty baseUrl after env interpolation.`,
        );
      }
    }
  }

  return result.output;
}

export function parseModelsConfigText(
  text: string,
  format: "yaml" | "json",
  env: NodeJS.ProcessEnv = process.env,
): ModelsFileConfig {
  const trimmed = text.trim();
  if (!trimmed) throw new ModelProviderConfigError("models config file is empty.");
  let decoded: unknown;
  try {
    decoded = format === "json" ? JSON.parse(trimmed) : parseYaml(trimmed);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new ModelProviderConfigError(`Failed to parse models ${format}: ${reason}`);
  }
  return parseModelsFileConfig(decoded, env);
}

export function resolveModelsConfigPath(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string | null {
  const explicit = (env.FLUE_MODELS_CONFIG ?? "").trim();
  if (explicit) {
    const absolute = isAbsolute(explicit) ? explicit : resolve(cwd, explicit);
    if (!existsSync(absolute)) {
      throw new ModelProviderConfigError(
        `FLUE_MODELS_CONFIG points to missing file: ${absolute}`,
      );
    }
    return absolute;
  }
  for (const candidate of DEFAULT_MODELS_CONFIG_CANDIDATES) {
    const absolute = resolve(cwd, candidate);
    if (existsSync(absolute)) return absolute;
  }
  return null;
}

/**
 * Load models.yaml/json from disk. Returns null when no config file exists
 * (caller may apply a minimal built-in fallback for tests only).
 */
export function loadModelsFileConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): { path: string; config: ModelsFileConfig } | null {
  const path = resolveModelsConfigPath(env, cwd);
  if (!path) return null;
  const text = readFileSync(path, "utf8");
  return { path, config: parseModelsConfigText(text, formatFromPath(path), env) };
}
