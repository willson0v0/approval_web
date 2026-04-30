import Database from 'better-sqlite3';

const DB_PATH = process.env.ROOT_DAEMON_DB_PATH ?? '/var/lib/root-daemon/root-daemon.db';

// Read-only connection for queries
export function openReadonly(): Database.Database {
  return new Database(DB_PATH, { readonly: true });
}

// Read-write connection for approve/confirm writes
export function openReadWrite(): Database.Database {
  return new Database(DB_PATH);
}

// Singleton readonly db for general use
let _db: Database.Database | null = null;
export function getDb(): Database.Database {
  if (!_db) {
    _db = openReadonly();
  }
  return _db;
}

export { DB_PATH };

export function runMigrations(): void {
  const db = openReadWrite();
  try {
    // Create tasks table if it doesn't exist (for standalone/test use)
    db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        task_id TEXT PRIMARY KEY,
        command TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'PENDING',
        machine_label TEXT NOT NULL DEFAULT 'vps',
        request_id TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        agent_session_id TEXT,
        submitted_at INTEGER,
        timeout_sec INTEGER NOT NULL DEFAULT 300,
        submitted_by TEXT,
        executed_at INTEGER
      )
    `);

    // 用 PRAGMA table_info 检查列是否存在，不存在才 ALTER
    const cols = (db.pragma('table_info(tasks)') as Array<{name: string}>).map(c => c.name);

    if (!cols.includes('machine_label')) {
      db.exec("ALTER TABLE tasks ADD COLUMN machine_label TEXT NOT NULL DEFAULT 'vps'");
    }
    if (!cols.includes('request_id')) {
      db.exec("ALTER TABLE tasks ADD COLUMN request_id TEXT NOT NULL DEFAULT ''");
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_request_id ON tasks(request_id) WHERE request_id != ''");
    }
    if (!cols.includes('executed_at')) {
      db.exec("ALTER TABLE tasks ADD COLUMN executed_at INTEGER");
    }
    if (!cols.includes('risk_hint')) {
      db.exec("ALTER TABLE tasks ADD COLUMN risk_hint TEXT");
    }
  } finally {
    db.close();
  }
}
