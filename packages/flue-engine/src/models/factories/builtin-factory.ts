import type { ModelProviderFactory } from "../factory.js";
import type { CreatedModelProvider, ModelProviderEntry } from "../types.js";
import { ModelProviderConfigError } from "../types.js";

/**
 * Concrete factory for FLUE/pi-ai built-in providers
 * (amazon-bedrock, anthropic, openai, google, openrouter, …).
 * These are declared for the build (`flue.config.ts` providers list);
 * pi-ai ships the actual implementation.
 */
export class BuiltinModelProviderFactory implements ModelProviderFactory {
  readonly type: string;

  constructor(type: string) {
    this.type = type;
  }

  create(entry: ModelProviderEntry): CreatedModelProvider {
    if (entry.type !== this.type) {
      throw new ModelProviderConfigError(
        `BuiltinModelProviderFactory("${this.type}") cannot create type "${entry.type}".`,
      );
    }
    if ("baseUrl" in entry) {
      throw new ModelProviderConfigError(
        `Provider type "${this.type}" is a builtin and does not accept baseUrl/models; ` +
          `use type: openai-compatible for custom endpoints.`,
      );
    }
    const id = ("id" in entry && entry.id?.trim() ? entry.id.trim() : this.type) as string;
    return { kind: "builtin", id };
  }
}

/** Common built-ins enabled out of the box via config/models.yaml. */
export const DEFAULT_BUILTIN_FACTORY_TYPES = [
  "amazon-bedrock",
  "anthropic",
  "openai",
  "google",
  "openrouter",
  "azure",
  "groq",
  "together",
] as const;

export function createBuiltinFactories(
  types: readonly string[] = DEFAULT_BUILTIN_FACTORY_TYPES,
): BuiltinModelProviderFactory[] {
  return types.map((type) => new BuiltinModelProviderFactory(type));
}
