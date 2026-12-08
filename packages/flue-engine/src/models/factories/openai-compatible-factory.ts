import { createProvider, envApiKeyAuth, type Provider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

import type { ModelProviderFactory } from "../factory.js";
import type {
  CreatedModelProvider,
  ModelProviderEntry,
  OpenAiCompatibleProviderEntry,
} from "../types.js";
import { ModelProviderConfigError } from "../types.js";

function keylessApiKeyAuth(name: string) {
  return {
    name,
    resolve: async () => ({ auth: {}, source: name }),
  };
}

function isOpenAiCompatibleEntry(
  entry: ModelProviderEntry,
): entry is OpenAiCompatibleProviderEntry {
  return entry.type === "openai-compatible";
}

/**
 * Concrete factory for OpenAI-compatible HTTP endpoints:
 * local Ollama/vLLM, Cursor-style gateways, LiteLLM / distributed agent meshes.
 */
export class OpenAiCompatibleModelProviderFactory implements ModelProviderFactory {
  readonly type = "openai-compatible";

  create(entry: ModelProviderEntry): CreatedModelProvider {
    if (!isOpenAiCompatibleEntry(entry)) {
      throw new ModelProviderConfigError(
        `OpenAiCompatibleModelProviderFactory cannot create type "${entry.type}".`,
      );
    }
    return { kind: "runtime", provider: this.buildProvider(entry) };
  }

  buildProvider(entry: OpenAiCompatibleProviderEntry): Provider {
    const auth = entry.apiKeyEnv
      ? { apiKey: envApiKeyAuth(`${entry.id} API key`, [entry.apiKeyEnv]) }
      : { apiKey: keylessApiKeyAuth(`${entry.name ?? entry.id} (keyless)`) };

    return createProvider({
      id: entry.id,
      name: entry.name ?? entry.id,
      baseUrl: entry.baseUrl,
      auth,
      models: entry.models.map((model) => ({
        id: model.id,
        name: model.name ?? model.id,
        api: "openai-completions" as const,
        provider: entry.id,
        baseUrl: entry.baseUrl,
        reasoning: false,
        input: ["text"] as Array<"text">,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: model.contextWindow ?? 128_000,
        maxTokens: model.maxTokens ?? 8192,
      })),
      api: openAICompletionsApi(),
    });
  }
}
