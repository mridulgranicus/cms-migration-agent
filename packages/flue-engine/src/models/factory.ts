import type { Provider } from "@earendil-works/pi-ai";

import type {
  CreatedModelProvider,
  ModelProviderConfig,
  ModelProviderEntry,
  ModelsFileConfig,
} from "./types.js";
import { ModelProviderConfigError } from "./types.js";

/**
 * Abstract product factory for a single provider `type` from models.yaml.
 * Concrete factories decide how to materialize builtin vs runtime providers.
 */
export interface ModelProviderFactory {
  /** Provider type key matching `providers[].type` in the config file. */
  readonly type: string;
  create(entry: ModelProviderEntry): CreatedModelProvider;
}

/**
 * Abstract Factory: holds concrete factories and creates the full provider set
 * from a file-based models config. New backends = register a new factory; no
 * hardcoding of Bedrock/Claude/local wiring in agents.
 */
export class ModelProviderAbstractFactory {
  private readonly factories = new Map<string, ModelProviderFactory>();

  register(factory: ModelProviderFactory): this {
    this.factories.set(factory.type, factory);
    return this;
  }

  get registeredTypes(): string[] {
    return [...this.factories.keys()].sort();
  }

  create(entry: ModelProviderEntry): CreatedModelProvider {
    const factory = this.factories.get(entry.type);
    if (!factory) {
      throw new ModelProviderConfigError(
        `No ModelProviderFactory registered for type "${entry.type}". ` +
          `Known types: ${this.registeredTypes.join(", ") || "(none)"}.`,
      );
    }
    return factory.create(entry);
  }

  /**
   * Materialize every provider entry from the file config into:
   * - builtin ids (for flue.config.ts / pi-ai built-ins)
   * - runtime Provider instances (for setProvider)
   */
  createFromConfig(file: ModelsFileConfig): {
    builtinProviders: string[];
    runtimeProviders: Provider[];
  } {
    const builtinProviders: string[] = [];
    const runtimeProviders: Provider[] = [];
    const seen = new Set<string>();

    for (const entry of file.providers) {
      const created = this.create(entry);
      if (created.kind === "builtin") {
        if (seen.has(created.id)) continue;
        seen.add(created.id);
        builtinProviders.push(created.id);
      } else {
        if (seen.has(created.provider.id)) {
          throw new ModelProviderConfigError(
            `Duplicate provider id "${created.provider.id}" in models config.`,
          );
        }
        seen.add(created.provider.id);
        runtimeProviders.push(created.provider);
      }
    }

    return { builtinProviders, runtimeProviders };
  }

  toModelProviderConfig(
    file: ModelsFileConfig,
    options?: { configPath?: string },
  ): ModelProviderConfig {
    const { builtinProviders } = this.createFromConfig(file);
    const code = file.roles.code?.trim() || file.roles.orchestrator;
    return {
      ...(options?.configPath ? { configPath: options.configPath } : {}),
      builtinProviders,
      roles: {
        orchestrator: file.roles.orchestrator,
        general: file.roles.general,
        code,
      },
      providerEntries: file.providers,
    };
  }
}
