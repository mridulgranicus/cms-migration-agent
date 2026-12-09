-- Bulk migration batches (parent run + per-page items).

CREATE TABLE IF NOT EXISTS migration_batches (
  batch_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  default_source_adapter TEXT NOT NULL DEFAULT '',
  unknown_content_type_policy TEXT NOT NULL DEFAULT 'fallback_general',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_migration_batches_project
  ON migration_batches (project_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS migration_batch_items (
  item_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES migration_batches(batch_id) ON DELETE CASCADE,
  source_url TEXT NOT NULL,
  source_record_id TEXT NOT NULL DEFAULT '',
  title_hint TEXT NOT NULL DEFAULT '',
  parent_path TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  conversation_id TEXT NOT NULL DEFAULT '',
  trail_id TEXT NOT NULL DEFAULT '',
  document_id TEXT NOT NULL DEFAULT '',
  target_entity_id TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL DEFAULT '',
  content_type_resolution TEXT NOT NULL DEFAULT '',
  proposed_content_type TEXT NOT NULL DEFAULT '',
  page_kind TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, source_url)
);

CREATE INDEX IF NOT EXISTS idx_batch_items_status
  ON migration_batch_items (batch_id, status);
