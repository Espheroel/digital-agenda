import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

const REQUIRED_COLUMNS = [
  { table: 'ideas', column: 'author_name', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'ideas', column: 'content', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'ideas', column: 'description', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'tasks', column: 'assignee', definition: "TEXT NOT NULL DEFAULT ''" },
  { table: 'activity_logs', column: 'drive_file_id', definition: 'TEXT' },
  { table: 'activity_logs', column: 'meta', definition: "TEXT NOT NULL DEFAULT '{}'" },
  { table: 'oauth_tokens', column: 'granted_scopes', definition: "TEXT NOT NULL DEFAULT ''" },
];

function getTableColumns(db, tableName) {
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return new Set(rows.map((r) => r.name));
}

function ensureCanonicalColumns(db) {
  const cache = new Map();
  for (const spec of REQUIRED_COLUMNS) {
    if (!cache.has(spec.table)) {
      cache.set(spec.table, getTableColumns(db, spec.table));
    }
    const cols = cache.get(spec.table);
    if (cols.size === 0) continue; // table not created yet
    if (!cols.has(spec.column)) {
      db.exec(`ALTER TABLE ${spec.table} ADD COLUMN ${spec.column} ${spec.definition};`);
      cols.add(spec.column);
    }
  }
}

export function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    db.prepare(`SELECT version FROM schema_migrations`).all().map((r) => r.version)
  );

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const insertMigration = db.prepare(
    `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
  );

  const executed = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    if (file === '002_canonical_upgrade.sql' || file === '004_oauth_scopes.sql') {
      ensureCanonicalColumns(db);
    }
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.exec(sql);
    insertMigration.run(file, new Date().toISOString());
    executed.push(file);
  }

  return executed;
}
