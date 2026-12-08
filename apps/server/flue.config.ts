import { defineConfig } from "@flue/runtime/config";
import { resolveBuiltinProvidersForFlueConfig } from "@cms-migrator/flue-engine";

/**
 * Built-in pi-ai providers come from `config/models.yaml` (or FLUE_MODELS_CONFIG),
 * not hardcoded here. Runtime OpenAI-compatible providers are created by the
 * ModelProviderAbstractFactory and registered via setProvider() in app.ts.
 */
const providers = resolveBuiltinProvidersForFlueConfig();

export default defineConfig({
  target: "node",
  app: "./src/app.ts",
  db: "./src/db.ts",
  agents: "./src/agents/*.ts",
  providers,
});
