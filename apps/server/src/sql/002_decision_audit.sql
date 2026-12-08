-- Append-only migration decision audit trails (revisit + recreate).

CREATE TABLE IF NOT EXISTS migration_decision_trails (
  trail_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  conversation_id TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  target_cms_type TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  sealed_document JSONB,
  sealed_document_id TEXT NOT NULL DEFAULT '',
  target_entity_id TEXT NOT NULL DEFAULT '',
  recreate_of_trail_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_decision_trails_project_source
  ON migration_decision_trails (project_id, source_url);

CREATE INDEX IF NOT EXISTS idx_decision_trails_conversation
  ON migration_decision_trails (conversation_id);

CREATE TABLE IF NOT EXISTS migration_decisions (
  decision_id TEXT PRIMARY KEY,
  trail_id TEXT NOT NULL REFERENCES migration_decision_trails(trail_id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  summary TEXT NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  skill_name TEXT NOT NULL DEFAULT '',
  tool_name TEXT NOT NULL DEFAULT '',
  model_id TEXT NOT NULL DEFAULT '',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_decisions_trail_recorded
  ON migration_decisions (trail_id, recorded_at);
