# 2. Architecture

## High-level system context

```mermaid
flowchart LR
  subgraph Operators
    U[Migration operator]
    IdP[OIDC IdP<br/>Cognito / Entra / Okta]
  end

  subgraph AgentRuntime["CMS Migration Agent"]
    Hono[Hono HTTP API]
    FLUE[FLUE UniversalMigrationAgent]
    Tools[Execution tools]
    Vault[AES-256-GCM secret vault]
  end

  subgraph Sources
    Heroku[(Heroku Postgres / API)]
    Web[Public HTML]
  end

  subgraph Persistence
    RDS[(Amazon RDS PostgreSQL)]
    S3[(Amazon S3 media / VFS)]
    SM[AWS Secrets Manager]
  end

  subgraph Models
    Bedrock[Amazon Bedrock]
    Other[Claude / OpenAI / local]
  end

  subgraph Targets
    Drupal[Drupal 10/11 JSON:API]
    Headless[Headless JSON / other CMS]
  end

  U --> IdP --> Hono
  U --> Hono
  Hono --> FLUE
  FLUE --> Tools
  Tools --> Heroku
  Tools --> Web
  Tools --> Drupal
  Tools --> Headless
  FLUE --> Bedrock
  FLUE --> Other
  Tools --> RDS
  Tools --> S3
  Vault --> SM
```

## Monorepo layout

```text
cms-migration-agent/
├── apps/server/              # Hono + FLUE HTTP host (Dockerfile)
├── packages/
│   ├── core-ir/              # IR, taxonomy, plan verifier, adapter contracts
│   ├── source-web/           # SSRF-hardened scrape adapter
│   ├── source-heroku/        # Heroku Postgres/API adapter
│   ├── target-drupal/        # Drupal JSON:API + SDC + Paragraphs
│   ├── target-headless-json/ # Portable JSON target
│   └── flue-engine/          # Agent, tools, config, model factories, vault
├── config/models.yaml        # AI provider config (Abstract Factory input)
├── examples/drupal-sdc/      # Sample SDC YAMLs + taxonomy.yaml
├── infra/aws/                # AWS hosting notes
└── docs/                     # This documentation
```

## Runtime layering

```mermaid
flowchart TB
  subgraph Presentation
    HTTP["Hono routes<br/>/health · /api/agents/migration · /api/approvals"]
  end

  subgraph Agent["flue-engine"]
    UMA[UniversalMigrationAgent]
    Plan[useMigrationPlan]
    Gate[useApprovalGate]
    MT[migration-tools]
    MPF[ModelProviderAbstractFactory]
    Reg[Project runtime registry]
  end

  subgraph Domain["core-ir"]
    IR[CanonicalDocument]
    Tax[TaxonomyRegistry]
    PlanV[verifyMigrationPlan]
    Adapters[SourceAdapter / TargetCmsAdapter]
  end

  subgraph AdaptersPkg["Adapter packages"]
    SW[source-web]
    SH[source-heroku]
    TD[target-drupal]
    TH[target-headless-json]
  end

  HTTP --> UMA
  UMA --> Plan
  UMA --> Gate
  UMA --> MT
  UMA --> MPF
  MT --> Reg
  Reg --> Adapters
  Adapters --> SW & SH & TD & TH
  Plan --> PlanV
  MT --> IR & Tax
```

## Data stores

| Store | Role |
|---|---|
| **FLUE durability DB** | Conversation / step replay (`@flue/postgres` on RDS, or SQLite in dev) |
| **`projects`** | Per-tenant source/target config, encrypted secrets ARN, taxonomy + component registries |
| **`migration_documents`** | Canonical IR JSON per source URL + target entity id |
| **`migration_decision_trails` / `migration_decisions`** | Append-only decision audit (revisit + recreate) |
| **`media_dedupe_index`** | SHA-256 → S3 key / target media id |
| **S3** | Large media and VFS blobs (not Postgres BYTEA) |
| **Secrets Manager** | OAuth client secrets, encryption keys (referenced by ARN on project) |

See schema: [`apps/server/src/sql/001_schema.sql`](../apps/server/src/sql/001_schema.sql), [`002_decision_audit.sql`](../apps/server/src/sql/002_decision_audit.sql).

## Trust boundaries

```mermaid
flowchart LR
  subgraph Untrusted
    Internet[Internet HTML]
    UserPrompt[LLM tool args]
  end

  subgraph Hardened
    SafeFetch[safeFetch SSRF guard]
    PlanVerify[Plan verifier]
    TaxVal[Taxonomy validator]
    BlockVal[Component registry validator]
    DraftOnly[Draft-only CMS writes]
    HITL[Human approval gate]
  end

  Internet --> SafeFetch
  UserPrompt --> PlanVerify
  UserPrompt --> TaxVal
  UserPrompt --> BlockVal
  TaxVal --> HITL
  DraftOnly --> HITL
```

- Source URLs must match the project `rootDomain` (exact host or `www.` twin).
- Execution tools stay **unmounted** until plan verification succeeds.
- CMS writes are always unpublished drafts.
- Deletes and weak taxonomy cannot be self-approved by the model.

## Local vs AWS topology

| Concern | Local / dev | AWS production |
|---|---|---|
| Compute | `npm run dev` on laptop | ECS Fargate + ALB |
| FLUE DB | In-memory SQLite when `DATABASE_URL` unset | RDS PostgreSQL |
| Media | Local / in-memory maps | S3 bucket |
| Models | Bedrock (AWS creds) or Ollama / Claude API | Bedrock via task IAM role |
| Auth | Optional `FLUE_DEV_AUTH_BYPASS` (dev only) | OIDC via Cognito / Entra / Okta |
| Secrets | `.env` + `APP_ENCRYPTION_KEY` | Secrets Manager + KMS |

Continue to [Migration flow](./03-migration-flow.md).
