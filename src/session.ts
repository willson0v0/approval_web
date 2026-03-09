import session from 'express-session';
import type { UserRole } from './auth';

const SESSION_SECRET = process.env.SESSION_SECRET;
const isTest = process.env.NODE_ENV === 'test';

// Fail hard in production if SESSION_SECRET is not set — never use a weak fallback
if (!SESSION_SECRET && !isTest) {
  throw new Error(
    'SESSION_SECRET environment variable is required in production. ' +
    'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(64).toString(\'hex\'))"'
  );
}

const secret = SESSION_SECRET ?? 'test-only-secret-not-for-production';

const secureCookie = process.env.COOKIE_SECURE !== 'false' && !isTest;

export const sessionMiddleware = session({
  secret,
  resave: false,
  saveUninitialized: false,
  name: 'sid',
  cookie: {
    httpOnly: true,
    secure: secureCookie,
    sameSite: 'lax',           // strict blocks cross-subdomain; lax is safe over HTTPS
    domain: isTest ? undefined : '.willson0v0.com', // share cookie across approval. and openclaw. subdomains (skip in test: supertest host doesn't match)
    maxAge: 86400000,          // 24 hours
  },
});

// Extend session type
declare module 'express-session' {
  interface SessionData {
    userId?: string;
    authenticated?: boolean;
    role?: UserRole;
  }
}
