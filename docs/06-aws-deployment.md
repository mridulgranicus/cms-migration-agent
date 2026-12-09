# 6. Deploy on AWS

This guide describes the **recommended production topology** for the migration agent and a related Drupal/headless stack. The repository ships a production Dockerfile and SQL schema; treat the ECS/RDS/S3 layout below as the reference architecture (also summarized in [`infra/aws/README.md`](../infra/aws/README.md)).

## Reference architecture

```mermaid
flowchart TB
  subgraph Public
    Users[Operators]
    CF[CloudFront optional]
  end

  subgraph VPC
    ALB[Internal or public ALB<br/>OIDC authenticate]
    ECS[ECS Fargate service<br/>cms-migration-agent]
    Worker[ECS worker tasks<br/>SQS consumers optional]
  end

  subgraph Data
    RDS[(RDS PostgreSQL)]
    S3[(S3 media bucket)]
    SM[Secrets Manager + KMS]
    SQS[SQS migration queue]
  end

  subgraph AI
    Bedrock[Amazon Bedrock]
  end

  subgraph CMS
    Drupal[Drupal on ECS/Aurora]
  end

  Users --> CF --> ALB --> ECS
  ECS --> RDS
  ECS --> S3
  ECS --> SM
  ECS --> Bedrock
  ECS --> Drupal
  SQS --> Worker
  Worker --> ECS
```

## Components

| AWS service | Purpose |
|---|---|
| **ECS Fargate** | Runs `apps/server/Dockerfile` (Node 24, non-root) |
| **ALB** | HTTPS termination; optional Cognito/OIDC authenticate action |
| **RDS PostgreSQL** | FLUE durability + `001_schema.sql` app tables |
| **S3** | Media bytes & large VFS objects (`media_dedupe_index.s3_key`) |
| **Secrets Manager + KMS** | `APP_ENCRYPTION_KEY`, OIDC secret, Drupal OAuth client secret |
| **Bedrock** | Default orchestrator / general models via task role (no static keys) |
| **SQS** (optional) | Bulk migration fan-out to worker tasks |
| **CloudWatch Logs** | Container stdout/stderr |

## Container image

Build from repo root:

```bash
docker build -f apps/server/Dockerfile -t cms-migration-agent:$(git rev-parse --short HEAD) .
# push to ECR
```

Image traits:

- Multi-stage build; runtime is `node:24-bookworm-slim`
- User `app` (UID 1001)
- `EXPOSE 3000`
- HEALTHCHECK hits `/health`
- CMD: `node apps/server/dist/server.mjs`

Ensure `config/models.yaml` is present in the image build context (copy `config/` into the Dockerfile if you customize paths — by default add):

```dockerfile
COPY config ./config
```

If your current Dockerfile does not yet copy `config/`, add that line in the build stage before shipping Bedrock-backed tasks.

## Required production environment

Set via task definition **secrets** (preferred) or SSM parameters:

```text
NODE_ENV=production
PORT=3000
DATABASE_URL=postgresql://...
S3_MEDIA_BUCKET=org-cms-migrator-media
AWS_REGION=us-east-1
APP_ENCRYPTION_KEY=...          # from Secrets Manager
SESSION_SIGNING_KEY=...
OIDC_ISSUER_URL=https://cognito-idp....amazonaws.com/....
OIDC_CLIENT_ID=...
OIDC_CLIENT_SECRET=...
OIDC_REDIRECT_URI=https://migrator.example.org/auth/callback
FLUE_MODELS_CONFIG=/app/config/models.yaml
```

Do **not** set `FLUE_DEV_AUTH_BYPASS` or `SCRAPING_ALLOW_LOCALHOST` in production.

## Database bootstrap

1. Provision RDS PostgreSQL (private subnets).
2. Apply FLUE / `@flue/postgres` migrations as required by your FLUE version.
3. Apply app schema:

```bash
psql "$DATABASE_URL" -f apps/server/src/sql/001_schema.sql
```

## S3 bucket

- Block public access
- SSE-KMS or SSE-S3
- Lifecycle rules for incomplete multipart uploads
- Bucket policy: only the ECS task role (and break-glass admin role)

Object key convention suggestion:

```text
s3://{bucket}/projects/{projectId}/media/{sha256}/{filename}
```

## Networking

| Flow | Guidance |
|---|---|
| Operators → ALB | HTTPS only; restrict SG to corporate CIDR or VPN |
| ALB → ECS | Port 3000; private subnets |
| ECS → RDS | SG allow 5432 from task SG only |
| ECS → S3 / Bedrock / Secrets Manager | VPC endpoints (recommended) or NAT |
| ECS → Drupal JSON:API | Private service discovery or internal ALB |
| ECS → legacy Heroku / public web | NAT egress; scrapes still SSRF-hardened |

## Heroku extraction paths

```mermaid
flowchart LR
  HPG[(Heroku Postgres follower)] -->|source-heroku| IR[Canonical IR]
  HTML[Public pages] -->|source-web safeFetch| IR
  IR --> Drupal
  IR --> S3
  IR --> RDS
```

Prefer **read-only follower / API export** when available so IDs, tags, and media URLs stay lossless. Use HTML scrape only when necessary.

## Drupal on AWS (target)

Recommended companion stack:

- ECS Fargate + Aurora PostgreSQL + S3 (`s3fs`) + CloudFront + ElastiCache Redis
- Modules: JSON:API, Simple OAuth, Media, Taxonomy, Content Moderation, **Paragraphs**, **SDC**, Redirect
- Agent writes only **drafts** composed of **reusable Paragraphs/SDC** — never proprietary layouts; editors publish in Drupal
- Taxonomy vocabularies are optional at migrate time; add controlled terms later if needed

## Headless transition

Because IR + Paragraphs + taxonomy + S3 media are structured:

1. Keep Drupal as the editorial CMS, front with Next.js/Astro on Amplify or CloudFront, **or**
2. Replay `migration_documents.ir_document` through a new `TargetCmsAdapter` without re-scraping

## Bulk migrations

In-app scaffold: [Batch & unknown types](./16-batch-and-unknown-types.md) (`create_migration_batch` → claim → migrate).

AWS scale-out (next):

1. Enqueue batch item ids / source URLs on SQS  
2. Worker task starts a FLUE conversation per message (`projectId` + URL + `batchId`/`itemId`)  
3. Respect `MAX_SESSION_COST_USD` and Bedrock quotas  
4. Dead-letter queue for failed verifies / CMS errors  
5. Persist batches via `003_migration_batches.sql` instead of in-memory store

## Deployment checklist

- [ ] ECR image built from Node 24 Dockerfile  
- [ ] `config/models.yaml` in the image  
- [ ] RDS schema applied  
- [ ] S3 bucket + task role ([IAM](./07-aws-iam.md))  
- [ ] Secrets Manager entries wired into task definition  
- [ ] OIDC redirect URIs match ALB/custom domain  
- [ ] `/health` passes target group health checks  
- [ ] Drupal OAuth client restricted to draft-capable scopes  
- [ ] CloudWatch alarms on 5xx, Bedrock throttles, DLQ depth  

Next: [AWS IAM](./07-aws-iam.md).
