# 10. AI model providers

Model wiring is **file-based** and constructed with an **Abstract Factory**. Agents never hardcode Bedrock vs Claude vs Ollama.

## Abstract Factory

```mermaid
classDiagram
  class ModelProviderFactory {
    <<interface>>
    +type: string
    +create(entry) CreatedModelProvider
  }
  class BuiltinModelProviderFactory {
    +create() builtin id for FLUE/pi-ai
  }
  class OpenAiCompatibleModelProviderFactory {
    +create() runtime Provider via setProvider
  }
  class ModelProviderAbstractFactory {
    +register(factory)
    +create(entry)
    +createFromConfig(file)
  }
  ModelProviderFactory <|.. BuiltinModelProviderFactory
  ModelProviderFactory <|.. OpenAiCompatibleModelProviderFactory
  ModelProviderAbstractFactory o-- ModelProviderFactory
```

| `providers[].type` | Factory | Result |
|---|---|---|
| `amazon-bedrock`, `anthropic`, `openai`, `google`, … | `BuiltinModelProviderFactory` | Listed in `flue.config.ts` providers |
| `openai-compatible` | `OpenAiCompatibleModelProviderFactory` | `setProvider()` at process start |

Register a new backend: implement `ModelProviderFactory`, then `createDefaultModelProviderFactory().register(yours)` (or extend the default factory builder).

## Config file

Path resolution order:

1. `FLUE_MODELS_CONFIG`
2. `config/models.local.yaml` / `.yml` / `.json`
3. `config/models.yaml` / `.yml` / `.json`

Supports `${VAR}` and `${VAR:-default}` interpolation.

### Profiles

**Bedrock (default `config/models.yaml`)**

```yaml
roles:
  orchestrator: amazon-bedrock/us.anthropic.claude-sonnet-4-6-v1:0
  general: amazon-bedrock/us.anthropic.claude-haiku-4-5-20251001-v1:0
providers:
  - type: amazon-bedrock
  - type: anthropic
  - type: openai
```

**Anthropic API**

```yaml
roles:
  orchestrator: anthropic/claude-sonnet-4-6
  general: anthropic/claude-haiku-4-5
providers:
  - type: anthropic
```

Requires `ANTHROPIC_API_KEY`.

**Local / distributed OpenAI-compatible**

```yaml
roles:
  orchestrator: local/llama3.1:8b
  general: local/llama3.1:8b
providers:
  - type: openai-compatible
    id: local
    baseUrl: ${OLLAMA_BASE_URL:-http://127.0.0.1:11434/v1}
    models:
      - id: llama3.1:8b
```

**Cursor-style gateway + LiteLLM mesh** — see comments in `config/models.yaml` and `config/models.local.example.yaml`.

## Runtime registration

`registerConfiguredModelProviders()` runs from:

- `apps/server/src/app.ts` (server boot)
- `UniversalMigrationAgent` module scope (`flue run` compatibility)

Builtin providers are **not** `setProvider`’d here — FLUE’s generated entry registers them from `flue.config.ts`, which calls `resolveBuiltinProvidersForFlueConfig()`.

## Role → agent binding

`UniversalMigrationAgent` calls `useModel(cfg.models.orchestrator)` where `orchestrator` comes from the file (optionally overridden by `FLUE_ORCHESTRATOR_MODEL` for CI).

Specifier format is always `provider/model-id`.

## Adding a custom factory type

```ts
import {
  ModelProviderAbstractFactory,
  createBuiltinFactories,
  OpenAiCompatibleModelProviderFactory,
} from "@cms-migrator/flue-engine";

const factory = new ModelProviderAbstractFactory();
for (const f of createBuiltinFactories()) factory.register(f);
factory.register(new OpenAiCompatibleModelProviderFactory());
factory.register({
  type: "my-mesh",
  create(entry) {
    // return { kind: "runtime", provider } or { kind: "builtin", id }
  },
});
```

Then use `type: my-mesh` entries in YAML (extend the Valibot schema in `models/types.ts` if you need structured fields).

Next: [Security](./11-security.md).
