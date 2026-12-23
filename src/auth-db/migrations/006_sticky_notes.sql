-- Sticky Notes / Quick Ideas board (SQLite)

CREATE TABLE IF NOT EXISTS sticky_notes (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  author_id TEXT,
  author_name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'amber' CHECK (color IN ('amber', 'rose', 'sky', 'emerald', 'violet', 'orange')),
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sticky_notes_pinned_updated ON sticky_notes(pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_sticky_notes_project ON sticky_notes(project_id);
CREATE INDEX IF NOT EXISTS idx_sticky_notes_color ON sticky_notes(color);
