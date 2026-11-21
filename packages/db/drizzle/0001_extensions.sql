-- Optional PostgreSQL 17 production extensions (pgcrypto, pg_trgm, pgvector).
-- Apply on PostgreSQL 17+pgvector deployments after 0000_initial.sql.
-- Kept separate so zero-Docker PGlite integration tests execute 0000_initial.sql cleanly.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE source_passages
  ADD COLUMN IF NOT EXISTS embedding vector(1536);

-- pg_trgm is strictly for lexical terms, theorem names, and identifiers (NOT math operators)
CREATE INDEX IF NOT EXISTS idx_source_passages_text_trgm
  ON source_passages USING GIN (text gin_trgm_ops);

-- HNSW cosine index for paraphrase & formal/oral semantic recall
CREATE INDEX IF NOT EXISTS idx_source_passages_embedding_hnsw
  ON source_passages USING hnsw (embedding vector_cosine_ops);
