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
