# 4. Install & run locally

## Prerequisites

| Requirement | Notes |
|---|---|
| **Node.js ≥ 24** | Matches `engines` and the production Dockerfile |
| **npm** | Workspaces monorepo |
| **Git** | Clone the repository |
| Optional: **Docker** | Run the server image locally |
| Optional: **Ollama** / API keys | If not using Amazon Bedrock defaults |
| Optional: **PostgreSQL** | Leave `DATABASE_URL` empty for SQLite/in-memory FLUE store in dev |

## 1. Clone and install

```bash
git clone <your-repo-url> cms-migration-agent
cd cms-migration-agent
npm install
```

## 2. Environment file

```bash
cp .env.example .env
```

Minimal **development** `.env`:

```bash
NODE_ENV=development
PORT=3000

# Generate once:
#   openssl rand -hex 32
APP_ENCRYPTION_KEY=<64-hex-chars>
SESSION_SIGNING_KEY=<at-least-32-chars>

# Dev-only (FORBIDDEN when NODE_ENV is production / unset):
FLUE_DEV_AUTH_BYPASS=true
SCRAPING_ALLOW_LOCALHOST=false

# Models: edit config/models.yaml; for local Ollama see config/models.local.example.yaml
# FLUE_MODELS_CONFIG=config/models.local.yaml
```

Fail-closed rule: if `NODE_ENV` is unset it is treated as **production** and missing OIDC/secrets will refuse to start.

## 3. Model configuration

Edit [`config/models.yaml`](../config/models.yaml) or copy the local example:

```bash
cp config/models.local.example.yaml config/models.local.yaml
# models.local.* is gitignored and preferred automatically when present
```

Examples:

**Amazon Bedrock (default file)** — needs AWS credentials in the standard chain (`aws configure`, env keys, or SSO).

**Anthropic Claude API** — set roles to `anthropic/...` in YAML and export `ANTHROPIC_API_KEY`.

**Local Ollama**:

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

Details: [Model providers](./10-model-providers.md).

## 4. Taxonomy (optional) & Drupal reusable components

**Taxonomy is optional.** You do **not** need a `taxonomy.yaml` to migrate.

- **With** a manifest — pass `taxonomyFilePath` when registering the project runtime (see [Taxonomy](./09-taxonomy.md)). Sample: `examples/drupal-sdc/taxonomy.yaml`.
- **Without** a manifest — the agent uses its **own intelligence with default context** (page title, HTML, source tags) and continues the migration.

**Drupal targets must use reusable components.** Register an SDC/Paragraphs `ComponentRegistry` (e.g. `createDefaultDrupalComponentRegistry()` or `loadDrupalSdcRegistry(...)`). The agent maps every page into those components — not freeform node body HTML or proprietary builders.

## 5. Verify the build

```bash
npm run typecheck
npm test
```

Expected: all Vitest suites pass (IR, taxonomy file load, Drupal adapter, FLUE e2e with faux provider, model factory, SSRF, config hardening).

## 6. Start the server

```bash
npm run dev
```

Health check:

```bash
curl -s http://127.0.0.1:3000/health
# {"ok":true}
```

Agent mount path: `/api/agents/migration`  
Approvals: `POST /api/approvals/:conversationId`

## 7. Register a project runtime (application code)

Adapters are bound in-process by `projectId`. Example for local headless testing:

```ts
import { registerProjectRuntime } from "@cms-migrator/flue-engine";
import { HerokuSourceAdapter } from "@cms-migrator/source-heroku";
import { createDefaultDrupalComponentRegistry } from "@cms-migrator/target-drupal";
import { HeadlessJsonTargetAdapter } from "@cms-migrator/target-headless-json";

const target = await new HeadlessJsonTargetAdapter({
  componentRegistry: createDefaultDrupalComponentRegistry(),
  taxonomyFilePath: "examples/drupal-sdc/taxonomy.yaml",
}).ready();

registerProjectRuntime({
  projectId: "local-demo",
  name: "Local demo",
  rootDomain: "legacy.example.org",
  sourceAdapters: new Map([
    ["source-heroku", new HerokuSourceAdapter({ /* ... */ })],
  ]),
  targetAdapter: target,
  taxonomyFilePath: "examples/drupal-sdc/taxonomy.yaml",
});
```

Then send FLUE client traffic with `initialData: { projectId: "local-demo" }`.

## 8. Docker (local image)

```bash
npm run build
docker build -f apps/server/Dockerfile -t cms-migration-agent:local .
docker run --rm -p 3000:3000 --env-file .env cms-migration-agent:local
```

The image runs as non-root UID 1001 and exposes a `/health` HEALTHCHECK.

## Common local pitfalls

| Symptom | Fix |
|---|---|
| Startup throws `ConfigError` | Set `NODE_ENV=development` and required secrets |
| Bedrock auth errors | Configure AWS credentials / region; or switch YAML to `anthropic` / `local` |
| Scrape blocked to localhost | Only with `SCRAPING_ALLOW_LOCALHOST=true` **and** `NODE_ENV=development\|test` |
| `No project runtime registered` | Call `registerProjectRuntime` before dispatching the agent |
| Taxonomy required vocab errors | Only applies when a controlled manifest is loaded — assign all `required: true` vocabs, or omit the file to use AI default context |
| Drupal rejects / empty paragraphs | Ensure component registry is loaded; map via `map_reusable_components` (SDC/Paragraphs only) |

Next: [Configuration reference](./05-configuration.md).
