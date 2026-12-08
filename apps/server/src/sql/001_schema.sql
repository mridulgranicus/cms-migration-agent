-- CMS-agnostic PostgreSQL schema (Amazon RDS PostgreSQL).
-- Replaces CMS-specific columns with pluggable target_cms_type + encrypted secrets
-- and stores large VFS/media blobs in Amazon S3 (s3_key) instead of Postgres BYTEA.

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_domain TEXT NOT NULL DEFAULT '',
  source_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  target_cms_type TEXT NOT NULL DEFAULT 'drupal',
  target_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  target_secrets_encrypted TEXT NOT NULL DEFAULT '',
  secrets_manager_arn TEXT NOT NULL DEFAULT '',
  taxonomy_registry JSONB NOT NULL DEFAULT '{}'::jsonb,
  component_registry JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS migration_documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  canonical_source_url TEXT NOT NULL,
  slug TEXT NOT NULL,
  ir_schema_version TEXT NOT NULL DEFAULT '1.0',
  ir_document JSONB NOT NULL,
  target_cms_type TEXT NOT NULL,
  target_entity_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, canonical_source_url)
);

CREATE TABLE IF NOT EXISTS media_dedupe_index (
  project_id TEXT NOT NULL REFERENCES projects(id),
  sha256 TEXT NOT NULL,
  source_url TEXT NOT NULL,
  s3_key TEXT NOT NULL DEFAULT '',
  target_media_id TEXT NOT NULL DEFAULT '',
  target_url TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT '',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, sha256)
);
