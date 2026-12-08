import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  ModelProviderAbstractFactory,
  ModelProviderConfigError,
  OpenAiCompatibleModelProviderFactory,
  createBuiltinFactories,
  createDefaultModelProviderFactory,
  createOpenAiCompatibleProvider,
  loadAppConfig,
  loadModelProviderConfig,
  parseModelsConfigText,
  resetModelProviderRegistrationForTests,
} from "@cms-migrator/flue-engine";

describe("File-based model config + Abstract Factory", () => {
  it("loads roles and builtins from config/models.yaml via abstract factory", () => {
    const cfg = loadModelProviderConfig({ NODE_ENV: "test" });
    expect(cfg.configPath).toMatch(/config\/models\.yaml$/);
    expect(cfg.builtinProviders).toEqual(["amazon-bedrock", "anthropic", "openai"]);
    expect(cfg.roles.orchestrator.startsWith("amazon-bedrock/")).toBe(true);
    expect(cfg.providerEntries.map((e) => e.type)).toEqual([
      "amazon-bedrock",
      "anthropic",
      "openai",
    ]);
  });

  it("creates runtime openai-compatible providers through the abstract factory", () => {
    const dir = mkdtempSync(join(tmpdir(), "models-cfg-"));
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(
      join(dir, "config/models.yaml"),
      `
version: 1
roles:
  orchestrator: local/llama3.1:8b
  general: anthropic/claude-haiku-4-5
providers:
  - type: anthropic
  - type: openai-compatible
    id: local
    name: Local Ollama
    baseUrl: \${OLLAMA_BASE_URL:-http://127.0.0.1:11434/v1}
    models:
      - id: llama3.1:8b
        contextWindow: 128000
`,
      "utf8",
    );

    const factory = createDefaultModelProviderFactory();
    const cfg = loadModelProviderConfig(
      { NODE_ENV: "test", OLLAMA_BASE_URL: "http://ollama.internal:11434/v1" },
      { cwd: dir, factory },
    );

    expect(cfg.builtinProviders).toEqual(["anthropic"]);
    expect(cfg.roles.orchestrator).toBe("local/llama3.1:8b");

    const file = parseModelsConfigText(
      `
version: 1
roles:
  orchestrator: local/llama3.1:8b
  general: anthropic/claude-haiku-4-5
providers:
  - type: anthropic
  - type: openai-compatible
    id: local
    baseUrl: http://ollama.internal:11434/v1
    models:
      - id: llama3.1:8b
`,
      "yaml",
    );
    const { runtimeProviders } = factory.createFromConfig(file);
    expect(runtimeProviders).toHaveLength(1);
    expect(runtimeProviders[0]?.id).toBe("local");
    expect(runtimeProviders[0]?.getModels().some((m) => m.id === "llama3.1:8b")).toBe(true);
  });

  it("allows registering additional concrete factories on the abstract factory", () => {
    const abstractFactory = new ModelProviderAbstractFactory();
    for (const f of createBuiltinFactories(["amazon-bedrock"])) {
      abstractFactory.register(f);
    }
    abstractFactory.register(new OpenAiCompatibleModelProviderFactory());
    abstractFactory.register({
      type: "cursor-agent",
      create: (entry) => {
        if (entry.type !== "cursor-agent") {
          throw new ModelProviderConfigError("wrong type");
        }
        // Reuse openai-compatible wiring under a custom type key.
        return new OpenAiCompatibleModelProviderFactory().create({
          type: "openai-compatible",
          id: "id" in entry && entry.id ? entry.id : "cursor-agent",
          baseUrl: "https://cursor.example/v1",
          apiKeyEnv: "CURSOR_GATEWAY_API_KEY",
          models: [{ id: "composer" }],
        });
      },
    });

    const created = abstractFactory.create({
      type: "cursor-agent",
      id: "cursor",
    });
    expect(created.kind).toBe("runtime");
    if (created.kind === "runtime") {
      expect(created.provider.id).toBe("cursor");
    }
  });

  it("lets FLUE_*_MODEL env override roles from the file only", () => {
    const cfg = loadModelProviderConfig({
      NODE_ENV: "test",
      FLUE_ORCHESTRATOR_MODEL: "anthropic/claude-sonnet-4-6",
      FLUE_GENERAL_MODEL: "openai/gpt-4.1-mini",
    });
    expect(cfg.roles.orchestrator).toBe("anthropic/claude-sonnet-4-6");
    expect(cfg.roles.general).toBe("openai/gpt-4.1-mini");
    expect(cfg.builtinProviders).toContain("amazon-bedrock");
  });

  it("rejects unknown factory types and bad role specifiers", () => {
    expect(() =>
      parseModelsConfigText(
        `
version: 1
roles:
  orchestrator: not-valid
  general: amazon-bedrock/x
providers:
  - type: amazon-bedrock
`,
        "yaml",
      ),
    ).toThrow(ModelProviderConfigError);

    const factory = createDefaultModelProviderFactory();
    expect(() => factory.create({ type: "does-not-exist" })).toThrow(ModelProviderConfigError);
  });

  it("keeps createOpenAiCompatibleProvider as a thin factory wrapper", () => {
    const provider = createOpenAiCompatibleProvider({
      id: "mesh",
      baseUrl: "http://litellm:4000/v1",
      apiKeyEnv: "LITELLM_API_KEY",
      models: [{ id: "migrate-orchestrator" }],
    });
    expect(provider.id).toBe("mesh");
    expect(provider.getModels()[0]?.id).toBe("migrate-orchestrator");
  });

  it("surfaces file-backed model config on AppConfig", () => {
    resetModelProviderRegistrationForTests();
    const app = loadAppConfig({
      NODE_ENV: "test",
      FLUE_ORCHESTRATOR_MODEL: "anthropic/claude-sonnet-4-6",
      FLUE_GENERAL_MODEL: "anthropic/claude-haiku-4-5",
    });
    expect(app.models.orchestrator).toBe("anthropic/claude-sonnet-4-6");
    expect(app.modelProviders.configPath).toMatch(/config\/models\.yaml$/);
  });
});
