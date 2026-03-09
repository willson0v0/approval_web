"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const supertest_1 = __importDefault(require("supertest"));
const bcrypt_1 = __importDefault(require("bcrypt"));
// Must set NODE_ENV before imports that use it
process.env.NODE_ENV = 'test';
// Mock DB to avoid needing real SQLite
vitest_1.vi.mock('../src/db', () => ({
    openReadonly: () => ({ close: () => { } }),
    openReadWrite: () => ({ close: () => { } }),
    getDb: () => ({ close: () => { } }),
}));
// Mock credentials
const ADMIN_PASS = 'testpassword123';
let passHash;
const app_1 = require("../src/app");
async function setup() {
    passHash = await bcrypt_1.default.hash(ADMIN_PASS, 10);
    process.env.APPROVAL_ADMIN_USER = 'admin';
    process.env.APPROVAL_ADMIN_PASS_HASH = passHash;
}
(0, vitest_1.describe)('Login routes', () => {
    (0, vitest_1.beforeEach)(async () => {
        await setup();
        // Reset failed logins
        const { failedLogins } = await Promise.resolve().then(() => __importStar(require('../src/auth')));
        failedLogins.clear();
    });
    (0, vitest_1.it)('GET /login returns 200 with login form', async () => {
        const app = (0, app_1.createApp)();
        const res = await (0, supertest_1.default)(app).get('/login');
        (0, vitest_1.expect)(res.status).toBe(200);
        (0, vitest_1.expect)(res.text).toContain('<form');
        (0, vitest_1.expect)(res.text).toContain('_csrf');
    });
    (0, vitest_1.it)('POST /login with correct credentials redirects to /', async () => {
        const app = (0, app_1.createApp)();
        // First get CSRF token
        const getRes = await (0, supertest_1.default)(app).get('/login');
        const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
        const csrfToken = csrfMatch?.[1] ?? '';
        const cookie = getRes.headers['set-cookie'];
        const res = await (0, supertest_1.default)(app)
            .post('/login')
            .set('Cookie', cookie)
            .send(`username=admin&password=${ADMIN_PASS}&_csrf=${csrfToken}`)
            .set('Content-Type', 'application/x-www-form-urlencoded');
        (0, vitest_1.expect)(res.status).toBe(302);
        (0, vitest_1.expect)(res.headers['location']).toBe('/');
    });
    (0, vitest_1.it)('POST /login with wrong credentials returns 401', async () => {
        const app = (0, app_1.createApp)();
        const getRes = await (0, supertest_1.default)(app).get('/login');
        const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
        const csrfToken = csrfMatch?.[1] ?? '';
        const cookie = getRes.headers['set-cookie'];
        const res = await (0, supertest_1.default)(app)
            .post('/login')
            .set('Cookie', cookie)
            .send(`username=admin&password=wrongpassword&_csrf=${csrfToken}`)
            .set('Content-Type', 'application/x-www-form-urlencoded');
        (0, vitest_1.expect)(res.status).toBe(401);
    });
    (0, vitest_1.it)('Unauthenticated request to /approve redirects to /login', async () => {
        const app = (0, app_1.createApp)();
        const res = await (0, supertest_1.default)(app).get('/approve?task_id=test');
        (0, vitest_1.expect)(res.status).toBe(302);
        (0, vitest_1.expect)(res.headers['location']).toBe('/login');
    });
    (0, vitest_1.it)('POST /logout destroys session and redirects to /login', async () => {
        const app = (0, app_1.createApp)();
        // Login first
        const getRes = await (0, supertest_1.default)(app).get('/login');
        const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
        const csrfToken = csrfMatch?.[1] ?? '';
        const cookie = getRes.headers['set-cookie'];
        const loginRes = await (0, supertest_1.default)(app)
            .post('/login')
            .set('Cookie', cookie)
            .send(`username=admin&password=${ADMIN_PASS}&_csrf=${csrfToken}`)
            .set('Content-Type', 'application/x-www-form-urlencoded');
        const sessionCookie = loginRes.headers['set-cookie'];
        // Get a new CSRF token for logout
        const approveGetRes = await (0, supertest_1.default)(app)
            .get('/login')
            .set('Cookie', sessionCookie);
        const csrfMatch2 = approveGetRes.text.match(/name="_csrf" value="([^"]+)"/);
        const csrfToken2 = csrfMatch2?.[1] ?? '';
        const logoutRes = await (0, supertest_1.default)(app)
            .post('/logout')
            .set('Cookie', sessionCookie)
            .send(`_csrf=${csrfToken2}`)
            .set('Content-Type', 'application/x-www-form-urlencoded');
        (0, vitest_1.expect)(logoutRes.status).toBe(302);
        (0, vitest_1.expect)(logoutRes.headers['location']).toBe('/login');
    });
});
