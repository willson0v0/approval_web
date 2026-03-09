"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.failedLogins = void 0;
exports.isLocked = isLocked;
exports.recordFailure = recordFailure;
exports.clearFailures = clearFailures;
exports.remainingAttempts = remainingAttempts;
exports.verifyCredentials = verifyCredentials;
const bcrypt_1 = __importDefault(require("bcrypt"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
function loadConfig() {
    const user = process.env.APPROVAL_ADMIN_USER;
    const hash = process.env.APPROVAL_ADMIN_PASS_HASH;
    if (user && hash) {
        return { username: user, passwordHash: hash };
    }
    const configPath = path_1.default.join(__dirname, '..', 'config.json');
    if (fs_1.default.existsSync(configPath)) {
        const raw = JSON.parse(fs_1.default.readFileSync(configPath, 'utf-8'));
        return raw;
    }
    throw new Error('No admin credentials configured. Set APPROVAL_ADMIN_USER/APPROVAL_ADMIN_PASS_HASH or create config.json');
}
const failedLogins = new Map();
exports.failedLogins = failedLogins;
const MAX_FAILURES = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes
function getKeys(ip, username) {
    return [ip, `${ip}:${username}`];
}
function isEntryLocked(entry) {
    if (!entry)
        return false;
    return entry.lockedUntil > 0 && Date.now() < entry.lockedUntil;
}
function isLocked(ip, username) {
    return getKeys(ip, username).some(k => isEntryLocked(failedLogins.get(k)));
}
function recordFailure(ip, username) {
    for (const key of getKeys(ip, username)) {
        const entry = failedLogins.get(key) ?? { count: 0, lockedUntil: 0 };
        entry.count += 1;
        if (entry.count >= MAX_FAILURES) {
            entry.lockedUntil = Date.now() + LOCK_DURATION_MS;
        }
        failedLogins.set(key, entry);
    }
}
function clearFailures(ip, username) {
    failedLogins.delete(`${ip}:${username}`);
    const ipEntry = failedLogins.get(ip);
    if (ipEntry && !isEntryLocked(ipEntry)) {
        failedLogins.delete(ip);
    }
}
function remainingAttempts(ip, username) {
    const counts = getKeys(ip, username).map(k => failedLogins.get(k)?.count ?? 0);
    const maxCount = Math.max(...counts);
    return Math.max(0, MAX_FAILURES - maxCount);
}
/**
 * Verify credentials. Returns the user's role on success, null on failure.
 */
async function verifyCredentials(username, password) {
    const config = loadConfig();
    // Check admin account
    const adminMatch = username === config.username &&
        (await bcrypt_1.default.compare(password, config.passwordHash));
    if (adminMatch)
        return 'admin';
    // Check test/viewer accounts
    for (const tu of config.testUsers ?? []) {
        if (username === tu.username) {
            const match = await bcrypt_1.default.compare(password, tu.passwordHash);
            if (match)
                return tu.role;
            // Wrong password for a known username — still return null (no role revealed)
            return null;
        }
    }
    // Unknown username — run a dummy bcrypt to prevent timing attacks
    await bcrypt_1.default.compare(password, config.passwordHash);
    return null;
}
