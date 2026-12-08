import type { Provider } from "@earendil-works/pi-ai";
import * as v from "valibot";

export type ModelRole = "orchestrator" | "general" | "code";

export const ModelCatalogEntrySchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  name: v.optional(v.string()),
  contextWindow: v.optional(v.number()),
  maxTokens: v.optional(v.number()),
});

/** Builtin pi-ai / FLUE provider (Bedrock, Anthropic, OpenAI, …). */
export const BuiltinProviderEntrySchema = v.object({
  type: v.pipe(
    v.string(),
    v.minLength(1),
    v.check(
      (value) => value !== "openai-compatible",
      'Use type "openai-compatible" with baseUrl + models for custom endpoints.',
    ),
  ),
  // Optional alias — defaults to `type` for builtins.
  id: v.optional(v.string()),
});

/** Runtime OpenAI-compatible endpoint (local, Cursor gateway, distributed mesh). */
export const OpenAiCompatibleProviderEntrySchema = v.object({
  type: v.literal("openai-compatible"),
  id: v.pipe(v.string(), v.minLength(1)),
  name: v.optional(v.string()),
  baseUrl: v.pipe(v.string(), v.minLength(1)),
  apiKeyEnv: v.optional(v.string()),
  models: v.pipe(v.array(ModelCatalogEntrySchema), v.minLength(1)),
});

export const ModelProviderEntrySchema = v.union([
  OpenAiCompatibleProviderEntrySchema,
  BuiltinProviderEntrySchema,
]);

export const ModelsFileConfigSchema = v.object({
  version: v.literal(1),
  roles: v.object({
    orchestrator: v.pipe(v.string(), v.minLength(1)),
    general: v.pipe(v.string(), v.minLength(1)),
    code: v.optional(v.string()),
  }),
  providers: v.array(ModelProviderEntrySchema),
});

export type ModelCatalogEntry = v.InferOutput<typeof ModelCatalogEntrySchema>;
export type BuiltinProviderEntry = v.InferOutput<typeof BuiltinProviderEntrySchema>;
export type OpenAiCompatibleProviderEntry = v.InferOutput<
  typeof OpenAiCompatibleProviderEntrySchema
>;
export type ModelProviderEntry = v.InferOutput<typeof ModelProviderEntrySchema>;
export type ModelsFileConfig = v.InferOutput<typeof ModelsFileConfigSchema>;

export type ModelProviderConfig = {
  /** Path the config was loaded from (if any). */
  configPath?: string;
  /** Built-in pi-ai provider ids for flue.config.ts. */
  builtinProviders: string[];
  /** Role → `provider/model-id` FLUE specifiers. */
  roles: Record<ModelRole, string>;
  /** Raw provider entries from the config file (factory input). */
  providerEntries: ModelProviderEntry[];
};

/** Product of a concrete ModelProviderFactory. */
export type CreatedModelProvider =
  | { kind: "builtin"; id: string }
  | { kind: "runtime"; provider: Provider };

export class ModelProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelProviderConfigError";
  }
}
