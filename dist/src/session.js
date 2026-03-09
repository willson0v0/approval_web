"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sessionMiddleware = void 0;
const express_session_1 = __importDefault(require("express-session"));
const SESSION_SECRET = process.env.SESSION_SECRET;
const isTest = process.env.NODE_ENV === 'test';
// Fail hard in production if SESSION_SECRET is not set — never use a weak fallback
if (!SESSION_SECRET && !isTest) {
    throw new Error('SESSION_SECRET environment variable is required in production. ' +
        'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(64).toString(\'hex\'))"');
}
const secret = SESSION_SECRET ?? 'test-only-secret-not-for-production';
const secureCookie = process.env.COOKIE_SECURE !== 'false' && !isTest;
exports.sessionMiddleware = (0, express_session_1.default)({
    secret,
    resave: false,
    saveUninitialized: false,
    name: 'sid',
    cookie: {
        httpOnly: true,
        secure: secureCookie,
        sameSite: 'lax', // strict blocks cross-subdomain; lax is safe over HTTPS
        domain: isTest ? undefined : '.willson0v0.com', // share cookie across approval. and openclaw. subdomains (skip in test: supertest host doesn't match)
        maxAge: 86400000, // 24 hours
    },
});
