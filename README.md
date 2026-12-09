# Generic CMS Migration Agent (FLUE)

A CMS-agnostic, headless-ready content migration framework built on **[FLUE](https://flueframework.com/)** (`@flue/runtime` 2.3.1, Node 24).

**Full end-user documentation:** [`docs/README.md`](./docs/README.md)

Designed for:
- **Heroku -> AWS** migrations (public scrape or direct Heroku Postgres / API export)
- **Reusable Drupal 10/11 components** (Paragraphs + SDC — no proprietary page-builder lock-in)
- **Optional taxonomy** — supply `taxonomy.yaml` for controlled vocabularies, or omit it and the AI classifies with default page context
- **Drupal = reusable components only** — Paragraphs + SDC from the component registry (no proprietary page builders)
- **Pluggable AI models** via `config/models.yaml` + Abstract Factory (Bedrock, Claude, OpenAI, local/distributed)
- **Complex-page interpretation** — CMS-agnostic skills + tools (region discovery, HTML normalize, accordions, tables, links → IR blocks); see [Migration flow](./docs/03-migration-flow.md) and [API reference](./docs/12-api-reference.md)
- **Headless-ready Canonical IR** that compiles to Drupal today or other CMS targets tomorrow without re-scraping

## Documentation map

| Guide | Contents |
|---|---|
| [Overview](./docs/01-overview.md) | What the tool does |
| [Architecture](./docs/02-architecture.md) | System & module diagrams |
| [Migration flow](./docs/03-migration-flow.md) | Plan → extract → interpret complex pages → classify → draft |
| [Local install](./docs/04-installation-local.md) | Prerequisites, `.env`, run, Docker |
| [Configuration](./docs/05-configuration.md) | Env vars, files, project runtime |
| [AWS deployment](./docs/06-aws-deployment.md) | ECS, RDS, S3, Bedrock topology |
| [AWS IAM](./docs/07-aws-iam.md) | Task roles, Bedrock/S3/Secrets policies |
| [Modules](./docs/08-modules.md) | Package-by-package reference |
| [Taxonomy](./docs/09-taxonomy.md) | Manifests & CMS-agnostic IDs |
| [Model providers](./docs/10-model-providers.md) | YAML + Abstract Factory |
| [Security](./docs/11-security.md) | SSRF, HITL, drafts, crypto |
| [API reference](./docs/12-api-reference.md) | HTTP + agent tools |
| [Operations](./docs/13-operations.md) | Runbooks & troubleshooting |
| [Extending](./docs/14-extending.md) | New adapters / factories / tools |
| [Decision audit](./docs/15-decision-audit.md) | Revisit decisions + recreate drafts |
| [Batch & unknown types](./docs/16-batch-and-unknown-types.md) | Bulk URL batches + unmatched content types |

## Packages

| Workspace | Package | Purpose |
|---|---|---|
| `packages/core-ir` | `@cms-migrator/core-ir` | Canonical IR, taxonomy, component registry, plan verifier, adapter contracts |
| `packages/source-web` | `@cms-migrator/source-web` | SSRF-hardened scrape adapter |
| `packages/source-heroku` | `@cms-migrator/source-heroku` | Heroku Postgres/API source adapter |
| `packages/target-drupal` | `@cms-migrator/target-drupal` | Drupal 10/11 JSON:API + SDC/Paragraphs + draft-only writes + export skills |
| `packages/target-headless-json` | `@cms-migrator/target-headless-json` | Portable headless JSON target |
| `packages/flue-engine` | `@cms-migrator/flue-engine` | Agent, skills, interpretation tools, model factories, vault, plan/approval hooks |
| `apps/server` | `@cms-migrator/server` | Hono + FLUE server + Dockerfile + SQL schema |

## Quick start (Node 24)

```bash
npm install
cp .env.example .env   # NODE_ENV=development + secrets
npm run typecheck
npm test
npm run dev
```

Models: edit [`config/models.yaml`](./config/models.yaml) (see [`config/models.local.example.yaml`](./config/models.local.example.yaml) for Ollama).  
Taxonomy sample: [`examples/drupal-sdc/taxonomy.yaml`](./examples/drupal-sdc/taxonomy.yaml).  
AWS notes: [`docs/06-aws-deployment.md`](./docs/06-aws-deployment.md) · [`infra/aws/README.md`](./infra/aws/README.md).
