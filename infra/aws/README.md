# Heroku -> AWS Migration & Hosting Guide

## 1. Extracting from Heroku
Use whichever source adapter fits your access to the legacy Heroku app (or both):
- **Direct export (`@cms-migrator/source-heroku`)**: Read directly from a read-only Heroku Postgres follower (or authenticated export endpoint) so you keep exact IDs, slugs, timestamps, tags, and S3/Cloudinary media URLs without lossy HTML scraping.
- **Public scrape (`@cms-migrator/source-web`)**: Use `safeFetch` (pinned DNS, full reserved IPv4/IPv6 blocklist, per-hop redirect validation, exact/www host policy) for pages where HTML is the only source of truth.

Both emit the exact same `RawSourceRecord` -> `CanonicalDocument` (IR).

## 2. Running the FLUE Migration Agent on AWS
- **Compute**: Amazon ECS Fargate (`apps/server/Dockerfile`, Node 24 non-root) behind an internal ALB with OIDC authentication.
- **Database**: Amazon RDS PostgreSQL (`DATABASE_URL`) for `@flue/postgres` runtime durability + `apps/server/src/sql/001_schema.sql`.
- **Object storage**: Amazon S3 (`S3_MEDIA_BUCKET`) for large media & VFS blobs (referenced via `media_dedupe_index.s3_key` instead of Postgres `BYTEA`).
- **Secrets**: AWS Secrets Manager + KMS for `APP_ENCRYPTION_KEY`, `SESSION_SIGNING_KEY`, and target CMS OAuth2 credentials (`projects.secrets_manager_arn`).
- **Models**: Amazon Bedrock via ECS task IAM role (no static AWS keys).
- **Bulk migrations**: SQS queue feeding ECS Fargate worker tasks, each dispatching FLUE durable turns.

## 3. Hosting Drupal 10/11 + Future Headless Frontend on AWS
- **Drupal 10/11**: ECS Fargate + Aurora PostgreSQL + S3 (`s3fs`) + CloudFront + ElastiCache Redis.
  - Enable core **JSON:API**, **Simple OAuth (OAuth2)**, **Media**, **Taxonomy**, **Content Moderation**, **Paragraphs**, **Single Directory Components (SDC)**, and **Redirect**.
  - All agent writes land as `moderation_state: "draft"` (`status: false`).
- **Headless transition (zero re-migration)**:
  - Because content is stored as structured Paragraphs + controlled Taxonomy + S3 Media, point a decoupled Next.js / Astro frontend (Amplify or CloudFront + ECS) at Drupal's JSON:API or GraphQL Compose endpoint — or replay stored `migration_documents.ir_document` JSON into another headless CMS via a new `TargetCmsAdapter`.
