SELECT pgmq.create('file-zipper');

CREATE TABLE IF NOT EXISTS files (
    file_id         TEXT PRIMARY KEY,
    file_name       TEXT NOT NULL,
    mime_type       TEXT,
    size_bytes      BIGINT NOT NULL CHECK (size_bytes >= 0),
    status          TEXT NOT NULL DEFAULT 'queued',
    progress        INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ,
    duration_ms     BIGINT,
    result_key      TEXT,
    error           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
