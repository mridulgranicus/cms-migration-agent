# 5. Configuration reference

Configuration comes from three layers:

1. **Environment variables** (`.env` / ECS task definition / Secrets Manager injection)
2. **Config files** (`config/models.yaml`, optional `taxonomy.yaml`)
3. **In-process project runtime** (`registerProjectRuntime` — adapters, rootDomain)

## Environment variables

### Runtime & process

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | *(unset = production)* | `development` / `test` relax secret checks; production is fail-closed |
| `PORT` | `3000` | HTTP listen port |
| `DATABASE_URL` | empty | RDS Postgres URL; empty → SQLite / in-memory FLUE store (dev) |
| `S3_MEDIA_BUCKET` | empty | Media / VFS bucket name |
| `AWS_REGION` | `us-east-1` | AWS region for S3 / Bedrock / Secrets Manager |
| `MAX_SESSION_COST_USD` | `4.00` | Soft session cost ceiling |

### Cryptography & sessions

| Variable | Required in prod | Description |
|---|---|---|
| `APP_ENCRYPTION_KEY` | Yes | 64 hex chars **or** ≥32-char secret → AES-256-GCM for project secrets |
| `SESSION_SIGNING_KEY` | Recommended | ≥32 chars HMAC key for session cookies; derived from OIDC secret if omitted |
| `COOKIE_SECURE` | `auto` | `true` / `false` / `auto` (HTTPS or production → secure) |

Generate keys:

```bash
openssl rand -hex 32   # APP_ENCRYPTION_KEY
openssl rand -hex 32   # SESSION_SIGNING_KEY
```

### OIDC (operator login)

| Variable | Description |
|---|---|
| `OIDC_ISSUER_URL` | Issuer (Cognito / Entra / Okta) |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | Confidential client |
| `OIDC_REDIRECT_URI` | Must match IdP app registration |
| `OIDC_ADMIN_ROLE` / `OIDC_USER_ROLE` | Role claim names (defaults `Admin` / `User`) |
| `OIDC_ADMIN_GROUP_IDS` / `OIDC_USER_GROUP_IDS` | CSV of group IDs mapped to roles |
| `OIDC_ALLOW_ALL_TENANT_USERS` | `true` grants User to any authenticated tenant subject |

### Dev-only switches (rejected in production)

| Variable | Effect |
|---|---|
| `FLUE_DEV_AUTH_BYPASS=true` | Skip OIDC in development/test |
| `SCRAPING_ALLOW_LOCALHOST=true` | Allow loopback scrapes in development/test |

### Models

| Variable | Description |
|---|---|
| `FLUE_MODELS_CONFIG` | Path to models YAML/JSON (else auto: `config/models.local.*` → `config/models.yaml`) |
| `FLUE_ORCHESTRATOR_MODEL` | Optional role override `provider/model-id` |
| `FLUE_GENERAL_MODEL` | Optional role override |
| `FLUE_CODE_MODEL` | Optional role override |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | Built-in provider credentials |
| `OLLAMA_BASE_URL`, `CURSOR_GATEWAY_*`, `LITELLM_*` | Interpolated by `${VAR}` in models.yaml |

Provider **lists and endpoints are not configured via env** — edit the YAML. See [Model providers](./10-model-providers.md).

## Config files

### `config/models.yaml`

```yaml
version: 1
roles:
  orchestrator: amazon-bedrock/us.anthropic.claude-sonnet-4-6-v1:0
  general: amazon-bedrock/us.anthropic.claude-haiku-4-5-20251001-v1:0
  code: amazon-bedrock/us.anthropic.claude-sonnet-4-6-v1:0
providers:
  - type: amazon-bedrock
  - type: anthropic
  - type: openai
  - type: openai-compatible
    id: local
    baseUrl: ${OLLAMA_BASE_URL:-http://127.0.0.1:11434/v1}
    models:
      - id: llama3.1:8b
```

`apps/server/flue.config.ts` reads **builtin** provider ids from this file for the FLUE build.

### Taxonomy manifest (optional)

**Not required.** If omitted, the agent uses AI + default page context for classification.  
If provided, see [Taxonomy](./09-taxonomy.md) and `examples/drupal-sdc/taxonomy.yaml`.

### Drupal component registry (required for Drupal targets)

Drupal migrations **must** bind a reusable SDC/Paragraphs `ComponentRegistry` (`loadDrupalSdcRegistry` or `createDefaultDrupalComponentRegistry`). Freeform body HTML is not the primary content model.

### Fail-closed loader

`loadAppConfig()` in `@cms-migrator/flue-engine`:

- Treats missing `NODE_ENV` as production
- Refuses example encryption keys and `FLUE_DEV_AUTH_BYPASS` outside development/test
- Surfaces model-file parse errors as `ConfigError`

## Project runtime (per migration project)

```ts
registerProjectRuntime({
  projectId: "city-parks",
  name: "City Parks migration",
  rootDomain: "legacy.city.gov",   // exact host or www twin for scrapes
  sourceAdapters: new Map([...]),
  targetAdapter: drupalOrHeadless,
  taxonomyFilePath: "config/taxonomy.yaml", // optional default for load_taxonomy_manifest
});
```

| Field | Purpose |
|---|---|
| `projectId` | Passed in agent `initialData`; keys adapter lookup |
| `rootDomain` | Source URL allowlist for plan verification + scrapes |
| `sourceAdapters` | Map of adapter id → `SourceAdapter` |
| `targetAdapter` | One `TargetCmsAdapter` |
| `taxonomyFilePath` | Host path used when the agent loads taxonomy without an explicit path |

## Database schema knobs

On each `projects` row (RDS):

| Column | Purpose |
|---|---|
| `source_config` / `target_config` | JSON adapter settings |
| `target_cms_type` | e.g. `drupal`, `headless-json` |
| `target_secrets_encrypted` | AES-GCM blob (app key) |
| `secrets_manager_arn` | Optional AWS Secrets Manager reference |
| `taxonomy_registry` / `component_registry` | JSON snapshots |

## Configuration checklist

**Local**

- [ ] `NODE_ENV=development`
- [ ] Encryption + session keys set
- [ ] `config/models.yaml` (or `.local`) points at reachable models
- [ ] Project runtime registered with correct `rootDomain`

**AWS**

- [ ] `NODE_ENV=production` (or unset)
- [ ] OIDC fully configured
- [ ] `DATABASE_URL`, `S3_MEDIA_BUCKET`, `AWS_REGION`
- [ ] Task role can call Bedrock / S3 / Secrets Manager (see [IAM](./07-aws-iam.md))
- [ ] No `FLUE_DEV_AUTH_BYPASS` / `SCRAPING_ALLOW_LOCALHOST`

Next: [AWS deployment](./06-aws-deployment.md).
