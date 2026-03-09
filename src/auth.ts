import bcrypt from 'bcrypt';
import fs from 'fs';
import path from 'path';

export type UserRole = 'admin' | 'viewer';

interface AdminConfig {
  username: string;
  passwordHash: string;
}

interface TestUser {
  username: string;
  passwordHash: string;
  role: UserRole;
}

interface Config extends AdminConfig {
  testUsers?: TestUser[];
}

function loadConfig(): Config {
  const user = process.env.APPROVAL_ADMIN_USER;
  const hash = process.env.APPROVAL_ADMIN_PASS_HASH;
  if (user && hash) {
    return { username: user, passwordHash: hash };
  }
  const configPath = path.join(__dirname, '..', 'config.json');
  if (fs.existsSync(configPath)) {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Config;
    return raw;
  }
  throw new Error('No admin credentials configured. Set APPROVAL_ADMIN_USER/APPROVAL_ADMIN_PASS_HASH or create config.json');
}

// ─── Brute-force protection ──────────────────────────────────────────────────

interface LockEntry {
  count: number;
  lockedUntil: number; // ms timestamp, 0 = not locked
}

const failedLogins = new Map<string, LockEntry>();

const MAX_FAILURES = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes

function getKeys(ip: string, username: string): string[] {
  return [ip, `${ip}:${username}`];
}

function isEntryLocked(entry: LockEntry | undefined): boolean {
  if (!entry) return false;
  return entry.lockedUntil > 0 && Date.now() < entry.lockedUntil;
}

export function isLocked(ip: string, username: string): boolean {
  return getKeys(ip, username).some(k => isEntryLocked(failedLogins.get(k)));
}

export function recordFailure(ip: string, username: string): void {
  for (const key of getKeys(ip, username)) {
    const entry = failedLogins.get(key) ?? { count: 0, lockedUntil: 0 };
    entry.count += 1;
    if (entry.count >= MAX_FAILURES) {
      entry.lockedUntil = Date.now() + LOCK_DURATION_MS;
    }
    failedLogins.set(key, entry);
  }
}

export function clearFailures(ip: string, username: string): void {
  failedLogins.delete(`${ip}:${username}`);
  const ipEntry = failedLogins.get(ip);
  if (ipEntry && !isEntryLocked(ipEntry)) {
    failedLogins.delete(ip);
  }
}

export function remainingAttempts(ip: string, username: string): number {
  const counts = getKeys(ip, username).map(k => failedLogins.get(k)?.count ?? 0);
  const maxCount = Math.max(...counts);
  return Math.max(0, MAX_FAILURES - maxCount);
}

/**
 * Verify credentials. Returns the user's role on success, null on failure.
 */
export async function verifyCredentials(
  username: string,
  password: string
): Promise<UserRole | null> {
  const config = loadConfig();

  // Check admin account
  const adminMatch =
    username === config.username &&
    (await bcrypt.compare(password, config.passwordHash));
  if (adminMatch) return 'admin';

  // Check test/viewer accounts
  for (const tu of config.testUsers ?? []) {
    if (username === tu.username) {
      const match = await bcrypt.compare(password, tu.passwordHash);
      if (match) return tu.role;
      // Wrong password for a known username — still return null (no role revealed)
      return null;
    }
  }

  // Unknown username — run a dummy bcrypt to prevent timing attacks
  await bcrypt.compare(password, config.passwordHash);
  return null;
}

// Export for testing
export { failedLogins };
