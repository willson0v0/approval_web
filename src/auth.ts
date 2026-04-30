import bcrypt from 'bcrypt';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';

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

// ─── Agent API Key Auth ───────────────────────────────────────────────────────

/**
 * Parse AGENT_API_KEYS env var.
 * Format: "machineLabel:hexKey,machineLabel2:hexKey2"
 * Returns Map<apiKey, machineLabel>
 */
export function parseAgentApiKeys(raw?: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!raw) return map;
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim();
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const label = trimmed.slice(0, colonIdx).trim();
    const key = trimmed.slice(colonIdx + 1).trim();
    if (label && key) {
      map.set(key, label);
    }
  }
  return map;
}

/**
 * Authenticate by Bearer token against AGENT_API_KEYS env var.
 * Returns machineLabel on success, null on failure.
 */
export function authenticateAgent(authHeader: string | undefined): string | null {
  if (!authHeader?.startsWith('Bearer ')) return null;
  const key = authHeader.slice(7).trim();
  const keyMap = parseAgentApiKeys(process.env['AGENT_API_KEYS']);
  return keyMap.get(key) ?? null;
}

/** Alias for authenticateAgent (for routes that use the longer name) */
export const authenticateAgentRequest = authenticateAgent;

/**
 * Express middleware for agent API key auth.
 * Checks Authorization: Bearer <key> header against AGENT_API_KEYS env.
 * Sets req.machineLabel on success.
 */
export function agentAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  const machineLabel = authenticateAgent(req.headers['authorization']);
  if (!machineLabel) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  (req as Request & { machineLabel: string }).machineLabel = machineLabel;
  next();
}

// ─── Nova API Key Auth ────────────────────────────────────────────────────────

/**
 * Verify a Bearer token against the NOVA_API_KEY environment variable.
 * Uses crypto.timingSafeEqual() for constant-time comparison.
 * Returns false if NOVA_API_KEY is not set (fail-close).
 */
export function verifyNovaKey(authHeader: string | undefined): boolean {
  const expected = process.env['NOVA_API_KEY'];
  if (!expected) {
    return false; // fail-close: no key configured → deny all
  }
  if (!authHeader?.startsWith('Bearer ')) {
    return false;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return false;
  }

  const expectedBuf = Buffer.from(expected, 'utf-8');
  const actualBuf = Buffer.from(token, 'utf-8');

  if (expectedBuf.length !== actualBuf.length) {
    return false; // avoid timingSafeEqual throwing on length mismatch
  }

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Express middleware that validates Authorization: Bearer <token>
 * against the NOVA_API_KEY environment variable.
 */
export function novaAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (verifyNovaKey(req.headers.authorization)) {
    next();
  } else {
    res.status(401).json({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid or missing API key',
      },
    });
  }
}
