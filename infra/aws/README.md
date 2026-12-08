# Heroku → AWS (short reference)

For the full guide (diagrams, IAM policies, checklists), see:

- [AWS deployment](../../docs/06-aws-deployment.md)
- [AWS IAM integration](../../docs/07-aws-iam.md)
- [Documentation index](../../docs/README.md)

## 1. Extracting from Heroku

- **Direct export (`@cms-migrator/source-heroku`)**: Read-only Heroku Postgres follower or authenticated export — keeps IDs, slugs, timestamps, tags, media URLs.
- **Public scrape (`@cms-migrator/source-web`)**: SSRF-hardened `safeFetch` when HTML is the only source of truth.

Both emit the same `RawSourceRecord` → `CanonicalDocument` (IR).

## 2. Running the FLUE Migration Agent on AWS

- **Compute**: ECS Fargate (`apps/server/Dockerfile`, Node 24 non-root) behind an ALB with OIDC.
- **Database**: RDS PostgreSQL (`DATABASE_URL`) + `apps/server/src/sql/001_schema.sql`.
- **Object storage**: S3 (`S3_MEDIA_BUCKET`) for media / VFS (`media_dedupe_index.s3_key`).
- **Secrets**: Secrets Manager + KMS (`APP_ENCRYPTION_KEY`, OIDC, Drupal OAuth).
- **Models**: Amazon Bedrock via **ECS task IAM role** (see IAM doc); config in `config/models.yaml`.
- **Bulk**: SQS → Fargate workers dispatching durable FLUE turns.

## 3. Hosting Drupal 10/11 + headless frontend

- Drupal: ECS + Aurora + S3 (`s3fs`) + CloudFront + Redis.
- Enable JSON:API, Simple OAuth, Media, Taxonomy, Content Moderation, Paragraphs, SDC, Redirect.
- Agent writes are always `moderation_state: "draft"` (`status: false`).
- Headless: point Next.js/Astro at JSON:API, or replay `migration_documents.ir_document` through another `TargetCmsAdapter` without re-scraping.
