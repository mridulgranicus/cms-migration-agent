import { setProvider } from "@flue/runtime";

import { ModelProviderAbstractFactory } from "./factory.js";
import { createBuiltinFactories } from "./factories/builtin-factory.js";
import { OpenAiCompatibleModelProviderFactory } from "./factories/openai-compatible-factory.js";
import { loadModelsFileConfig } from "./load-models-config.js";
import {
  ModelProviderConfigError,
  type ModelProviderConfig,
  type ModelRole,
  type ModelsFileConfig,
} from "./types.js";

export type {
  CreatedModelProvider,
  ModelCatalogEntry,
  ModelProviderConfig,
  ModelProviderEntry,
  ModelRole,
  ModelsFileConfig,
  OpenAiCompatibleProviderEntry,
} from "./types.js";
export { ModelProviderConfigError } from "./types.js";
export { ModelProviderAbstractFactory } from "./factory.js";
export type { ModelProviderFactory } from "./factory.js";
export {
  BuiltinModelProviderFactory,
  createBuiltinFactories,
  DEFAULT_BUILTIN_FACTORY_TYPES,
} from "./factories/builtin-factory.js";
export { OpenAiCompatibleModelProviderFactory } from "./factories/openai-compatible-factory.js";
export {
  DEFAULT_MODELS_CONFIG_CANDIDATES,
  interpolateEnvString,
  loadModelsFileConfig,
  parseModelsConfigText,
  parseModelsFileConfig,
  resolveModelsConfigPath,
} from "./load-models-config.js";

/** @deprecated Prefer config/models.yaml — kept for tests referencing old name. */
export const DEFAULT_BUILTIN_MODEL_PROVIDERS = [
  "amazon-bedrock",
  "anthropic",
  "openai",
] as const;

/**
 * Build the default Abstract Factory with builtin + openai-compatible concrete factories.
 * Callers can `register()` additional factories for new backend types.
 */
export function createDefaultModelProviderFactory(): ModelProviderAbstractFactory {
  const abstractFactory = new ModelProviderAbstractFactory();
  for (const factory of createBuiltinFactories()) {
    abstractFactory.register(factory);
  }
  abstractFactory.register(new OpenAiCompatibleModelProviderFactory());
  return abstractFactory;
}

function applyRoleEnvOverrides(
  roles: Record<ModelRole, string>,
  env: NodeJS.ProcessEnv,
): Record<ModelRole, string> {
  const next = { ...roles };
  const orchestrator = env.FLUE_ORCHESTRATOR_MODEL?.trim();
  const general = env.FLUE_GENERAL_MODEL?.trim();
  const code = env.FLUE_CODE_MODEL?.trim();
  if (orchestrator) {
    if (!orchestrator.includes("/")) {
      throw new ModelProviderConfigError(
        `FLUE_ORCHESTRATOR_MODEL must be "provider/model-id" (got "${orchestrator}").`,
      );
    }
    next.orchestrator = orchestrator;
  }
  if (general) {
    if (!general.includes("/")) {
      throw new ModelProviderConfigError(
        `FLUE_GENERAL_MODEL must be "provider/model-id" (got "${general}").`,
      );
    }
    next.general = general;
  }
  if (code) {
    if (!code.includes("/")) {
      throw new ModelProviderConfigError(
        `FLUE_CODE_MODEL must be "provider/model-id" (got "${code}").`,
      );
    }
    next.code = code;
  } else if (orchestrator && !env.FLUE_CODE_MODEL?.trim()) {
    // When orchestrator is overridden and code is not, keep file code unless
    // the override implies a full profile switch — leave file `code` as-is.
  }
  return next;
}

function minimalTestFallback(): ModelsFileConfig {
  return {
    version: 1,
    roles: {
      orchestrator: "amazon-bedrock/us.anthropic.claude-sonnet-4-6-v1:0",
      general: "amazon-bedrock/us.anthropic.claude-haiku-4-5-20251001-v1:0",
      code: "amazon-bedrock/us.anthropic.claude-sonnet-4-6-v1:0",
    },
    providers: [
      { type: "amazon-bedrock" },
      { type: "anthropic" },
      { type: "openai" },
    ],
  };
}

/**
 * Load model provider config from `config/models.yaml` (or FLUE_MODELS_CONFIG).
 * Optional `FLUE_*_MODEL` env vars override roles only — provider definitions
 * stay in the config file and are created via {@link ModelProviderAbstractFactory}.
 */
export function loadModelProviderConfig(
  env: NodeJS.ProcessEnv = process.env,
  options?: {
    cwd?: string;
    factory?: ModelProviderAbstractFactory;
  },
): ModelProviderConfig {
  const factory = options?.factory ?? createDefaultModelProviderFactory();
  const loaded = loadModelsFileConfig(env, options?.cwd ?? process.cwd());

  const file = loaded?.config ?? minimalTestFallback();
  const base = factory.toModelProviderConfig(file, {
    ...(loaded?.path ? { configPath: loaded.path } : {}),
  });

  return {
    ...base,
    roles: applyRoleEnvOverrides(base.roles, env),
  };
}

/**
 * Builtin provider ids for `flue.config.ts`, read from the models config file.
 */
export function resolveBuiltinProvidersForFlueConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string[] {
  return loadModelProviderConfig(env, { cwd }).builtinProviders;
}

let registeredSignature: string | null = null;

/**
 * Create runtime providers via the Abstract Factory and register them with FLUE.
 * Builtin providers are listed for the build; they are not `setProvider`'d here.
 */
export function registerConfiguredModelProviders(
  env: NodeJS.ProcessEnv = process.env,
  options?: {
    cwd?: string;
    factory?: ModelProviderAbstractFactory;
  },
): ModelProviderConfig {
  const factory = options?.factory ?? createDefaultModelProviderFactory();
  const loaded = loadModelsFileConfig(env, options?.cwd ?? process.cwd());
  const file = loaded?.config ?? minimalTestFallback();
  const config = {
    ...factory.toModelProviderConfig(file, {
      ...(loaded?.path ? { configPath: loaded.path } : {}),
    }),
    roles: applyRoleEnvOverrides(
      {
        orchestrator: file.roles.orchestrator,
        general: file.roles.general,
        code: file.roles.code?.trim() || file.roles.orchestrator,
      },
      env,
    ),
  };

  const { runtimeProviders } = factory.createFromConfig(file);
  const signature = JSON.stringify({
    path: config.configPath ?? null,
    roles: config.roles,
    builtins: config.builtinProviders,
    runtimeIds: runtimeProviders.map((p) => p.id),
  });
  if (signature === registeredSignature) return config;

  for (const provider of runtimeProviders) {
    setProvider(provider);
  }
  registeredSignature = signature;
  return config;
}

/** Test helper: clear the registration memo. */
export function resetModelProviderRegistrationForTests(): void {
  registeredSignature = null;
}

/**
 * @deprecated Use OpenAiCompatibleModelProviderFactory via the abstract factory.
 * Kept as a thin wrapper for older call sites/tests.
 */
export function createOpenAiCompatibleProvider(
  config: {
    id: string;
    name?: string;
    baseUrl: string;
    apiKeyEnv?: string;
    models: Array<{ id: string; name?: string; contextWindow?: number; maxTokens?: number }>;
  },
) {
  const factory = new OpenAiCompatibleModelProviderFactory();
  const created = factory.create({
    type: "openai-compatible",
    id: config.id,
    baseUrl: config.baseUrl,
    models: config.models,
    ...(config.name ? { name: config.name } : {}),
    ...(config.apiKeyEnv ? { apiKeyEnv: config.apiKeyEnv } : {}),
  });
  if (created.kind !== "runtime") {
    throw new ModelProviderConfigError("Expected runtime openai-compatible provider.");
  }
  return created.provider;
}
