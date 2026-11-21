-- TutorAI v3 Initial PostgreSQL Schema
-- Compatible with both PostgreSQL 17+pgvector and embedded PGlite (zero-Docker tests).
-- Optional PostgreSQL extensions (pgcrypto, pg_trgm, vector) live in 0001_extensions.sql.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  is_guest BOOLEAN NOT NULL DEFAULT FALSE,
  role TEXT NOT NULL DEFAULT 'student',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'system',
  show_studio_sources BOOLEAN NOT NULL DEFAULT FALSE,
  reading_detail TEXT NOT NULL DEFAULT 'balanced',
  daily_budget_cap_micros BIGINT NOT NULL DEFAULT 500000,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  track TEXT NOT NULL DEFAULT 'lesson_by_lesson',
  syllabus TEXT,
  exam_date TIMESTAMPTZ,
  weekly_hours INTEGER,
  cover_icon TEXT,
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_courses_owner ON courses(owner_id);

CREATE TABLE IF NOT EXISTS course_units (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  module_title TEXT NOT NULL,
  lesson_title TEXT NOT NULL,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  explanation_version INTEGER NOT NULL DEFAULT 1,
  explanation_json JSONB,
  is_provisional BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_course_units_course ON course_units(course_id, order_index);

CREATE TABLE IF NOT EXISTS concepts (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES course_units(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  exam_frequency_weight REAL NOT NULL DEFAULT 1.0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_concepts_course ON concepts(course_id);

CREATE TABLE IF NOT EXISTS concept_prerequisites (
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  prerequisite_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  PRIMARY KEY (concept_id, prerequisite_id)
);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  role TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  current_version_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sources_course ON sources(course_id);

CREATE TABLE IF NOT EXISTS source_versions (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL DEFAULT 1,
  parser_version TEXT NOT NULL,
  parser_mode TEXT NOT NULL DEFAULT 'native_digital',
  manifest_json JSONB,
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  page_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_source_versions_source ON source_versions(source_id, version_number);

CREATE TABLE IF NOT EXISTS source_nodes (
  id TEXT PRIMARY KEY,
  source_version_id TEXT NOT NULL REFERENCES source_versions(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  parent_id TEXT,
  title TEXT NOT NULL,
  node_kind TEXT NOT NULL DEFAULT 'section',
  level INTEGER NOT NULL DEFAULT 1,
  page_start INTEGER,
  page_end INTEGER,
  order_index INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_source_nodes_version ON source_nodes(source_version_id, order_index);

CREATE TABLE IF NOT EXISTS source_passages (
  id TEXT PRIMARY KEY,
  source_version_id TEXT NOT NULL REFERENCES source_versions(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  node_id TEXT REFERENCES source_nodes(id) ON DELETE SET NULL,
  page_index INTEGER,
  page_label TEXT,
  order_index INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  symbolic_tokens TEXT NOT NULL DEFAULT '',
  embedding_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_source_passages_course ON source_passages(course_id, order_index);
CREATE INDEX IF NOT EXISTS idx_source_passages_text_fts
  ON source_passages USING GIN (to_tsvector('simple', text));
CREATE INDEX IF NOT EXISTS idx_source_passages_symbolic_fts
  ON source_passages USING GIN (to_tsvector('simple', symbolic_tokens));

CREATE TABLE IF NOT EXISTS source_regions (
  id TEXT PRIMARY KEY,
  source_version_id TEXT NOT NULL REFERENCES source_versions(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  passage_id TEXT REFERENCES source_passages(id) ON DELETE SET NULL,
  page_index INTEGER NOT NULL,
  page_label TEXT NOT NULL,
  x0 REAL NOT NULL,
  y0 REAL NOT NULL,
  x1 REAL NOT NULL,
  y1 REAL NOT NULL,
  reliability TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'figure',
  caption TEXT,
  crop_storage_key TEXT
);
CREATE INDEX IF NOT EXISTS idx_source_regions_course_page ON source_regions(course_id, page_index);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES course_units(id) ON DELETE SET NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  head_revision_id TEXT,
  head_sequence INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notes_owner_course ON notes(owner_id, course_id);

CREATE TABLE IF NOT EXISTS note_revisions (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  parent_revision_id TEXT,
  client_id TEXT NOT NULL,
  client_sequence INTEGER NOT NULL DEFAULT 0,
  client_mutation_id TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'student_draft',
  patch_id TEXT,
  document_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_note_revisions_note_mutation UNIQUE (note_id, client_mutation_id)
);
CREATE INDEX IF NOT EXISTS idx_note_revisions_note ON note_revisions(note_id, created_at);

CREATE TABLE IF NOT EXISTS note_anchors (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES note_revisions(id) ON DELETE CASCADE,
  block_id TEXT NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  exact_quote TEXT NOT NULL,
  prefix_context TEXT NOT NULL DEFAULT '',
  suffix_context TEXT NOT NULL DEFAULT '',
  expected_block_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'exact',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_note_anchors_note_rev ON note_anchors(note_id, revision_id);

CREATE TABLE IF NOT EXISTS didactic_reviews (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  base_revision_id TEXT NOT NULL REFERENCES note_revisions(id) ON DELETE CASCADE,
  open_doubt_block_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'open',
  questions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_didactic_reviews_note ON didactic_reviews(note_id);

CREATE TABLE IF NOT EXISTS patch_proposals (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  review_id TEXT REFERENCES didactic_reviews(id) ON DELETE SET NULL,
  anchor_id TEXT REFERENCES note_anchors(id) ON DELETE SET NULL,
  base_revision_id TEXT NOT NULL REFERENCES note_revisions(id) ON DELETE CASCADE,
  target_block_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  expected_block_hash TEXT NOT NULL,
  inline_start INTEGER,
  inline_end INTEGER,
  replacement_json JSONB,
  reason TEXT NOT NULL,
  citation_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  review_answer_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  decision TEXT,
  decision_idempotency_key TEXT,
  resulting_revision_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_patch_proposals_note ON patch_proposals(note_id, status);

CREATE TABLE IF NOT EXISTS study_attempts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  prompt_version INTEGER NOT NULL DEFAULT 1,
  prompt_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  without_aid BOOLEAN NOT NULL DEFAULT TRUE,
  mode TEXT NOT NULL DEFAULT 'certified_no_aid',
  confidence TEXT,
  submission_json JSONB,
  transcription_json JSONB,
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_study_attempts_owner_concept ON study_attempts(owner_id, concept_id);

CREATE TABLE IF NOT EXISTS attempt_hint_events (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES study_attempts(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hint_index INTEGER NOT NULL,
  hint_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_attempt_hint_events_attempt ON attempt_hint_events(attempt_id, hint_index);

CREATE TABLE IF NOT EXISTS learning_evidences (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES study_attempts(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  verdict TEXT NOT NULL,
  without_aid BOOLEAN NOT NULL,
  mode TEXT NOT NULL,
  confidence TEXT,
  oracle_payload_json JSONB,
  diagnostic TEXT NOT NULL DEFAULT '',
  valid_for_certification BOOLEAN NOT NULL DEFAULT FALSE,
  superseded_by_evidence_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learning_evidences_owner_concept ON learning_evidences(owner_id, concept_id);

CREATE TABLE IF NOT EXISTS concept_progress (
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'not_studied',
  last_evidence_id TEXT REFERENCES learning_evidences(id) ON DELETE SET NULL,
  gap_summary TEXT,
  fsrs_stability REAL NOT NULL DEFAULT 0,
  fsrs_difficulty REAL NOT NULL DEFAULT 0,
  fsrs_elapsed_days INTEGER NOT NULL DEFAULT 0,
  fsrs_scheduled_days INTEGER NOT NULL DEFAULT 0,
  fsrs_reps INTEGER NOT NULL DEFAULT 0,
  fsrs_lapses INTEGER NOT NULL DEFAULT 0,
  fsrs_state INTEGER NOT NULL DEFAULT 0,
  fsrs_last_review_at TIMESTAMPTZ,
  fsrs_due_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_id, concept_id)
);

CREATE TABLE IF NOT EXISTS recall_reminders (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  due_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL DEFAULT 'fsrs',
  completed_at TIMESTAMPTZ,
  completed_by TEXT,
  attempt_id TEXT REFERENCES study_attempts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_recall_reminders_owner_due ON recall_reminders(owner_id, due_at);

CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  idempotency_key TEXT,
  input_meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_meta_json JSONB,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_operations_owner ON operations(owner_id, created_at);

CREATE TABLE IF NOT EXISTS provider_attempts (
  id TEXT PRIMARY KEY,
  operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL,
  provider TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  model TEXT NOT NULL,
  outcome TEXT NOT NULL,
  http_status INTEGER,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cached_input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros BIGINT NOT NULL DEFAULT 0,
  latency_ms INTEGER,
  error_code TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_provider_attempts_op ON provider_attempts(operation_id, attempt_number);

CREATE TABLE IF NOT EXISTS budget_ledgers (
  scope_key TEXT NOT NULL,
  day_key TEXT NOT NULL,
  reserved_micros BIGINT NOT NULL DEFAULT 0,
  spent_micros BIGINT NOT NULL DEFAULT 0,
  cap_micros BIGINT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (scope_key, day_key)
);

CREATE TABLE IF NOT EXISTS budget_reservations (
  id TEXT PRIMARY KEY,
  operation_id TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  estimated_micros BIGINT NOT NULL,
  actual_micros BIGINT,
  status TEXT NOT NULL DEFAULT 'reserved',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reconciled_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_budget_reservations_account_day ON budget_reservations(account_id, day_key);
