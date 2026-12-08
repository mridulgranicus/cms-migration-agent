# Generic CMS Migration Agent (FLUE)

A CMS-agnostic, headless-ready content migration framework built on **[FLUE](https://flueframework.com/)** (`@flue/runtime` 2.3.1, Node 24).

Designed for:
- **Heroku -> AWS** migrations (both public web scraping and direct Heroku Postgres / API export)
- **Reusable Drupal 10/11 components** (**Paragraphs + Single Directory Components**, no Sigma or proprietary page-builder lock-in)
- **Controlled Taxonomy** from day one (validated vocabularies with confidence scoring and human-in-the-loop review)
- **Headless-CMS readiness** via a portable **Canonical Intermediate Representation (IR)** that compiles into Drupal JSON:API today or any headless CMS / decoupled frontend (Next.js, Astro, Strapi, Directus, Contentful, Sanity) tomorrow without re-scraping

## Packages

| Workspace | Package | Purpose |
|---|---|---|
| `packages/core-ir` | `@cms-migrator/core-ir` | Canonical IR (`CanonicalDocument`), semantic reusable component blocks, controlled Taxonomy validator, Component Registry, adapter interfaces, and real `verifyMigrationPlan` |
| `packages/source-web` | `@cms-migrator/source-web` | SSRF-hardened `safeFetch` (DNS pinning + full reserved IPv4/IPv6 blocklist) and sanitized HTML extraction |
| `packages/source-heroku` | `@cms-migrator/source-heroku` | Direct Heroku Postgres / API source adapter for lossless Heroku -> AWS extraction |
| `packages/target-drupal` | `@cms-migrator/target-drupal` | Drupal 10/11 JSON:API + Simple OAuth (OAuth2) + SDC `*.component.yml` loader + Paragraphs + Taxonomy + SHA-256 Media dedupe + Draft-only Content Moderation + Redirect adapter |
| `packages/target-headless-json` | `@cms-migrator/target-headless-json` | Portable headless JSON + taxonomy target adapter |
| `packages/flue-engine` | `@cms-migrator/flue-engine` | Fail-closed config, AES-256-GCM secret vault, FLUE `useMigrationPlan`, `useApprovalGate` (`useDelivery`), replay-safe `step.do` tools, and `"use agent"` `UniversalMigrationAgent` |
| `apps/server` | `@cms-migrator/server` | Hono + FLUE server (`flue.config.ts`, `vite.config.ts`, Node 24 `Dockerfile`, AWS RDS + S3 schema) |

## Quick Start (Node 24)

```bash
npm install
npm run typecheck
npm test
```

See `examples/drupal-sdc/` for sample reusable Drupal SDC `*.component.yml` files and `taxonomy.yaml`, and `infra/aws/README.md` for the Heroku -> AWS deployment plan.
