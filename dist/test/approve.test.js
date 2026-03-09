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
// Set test env before imports
process.env.NODE_ENV = 'test';
const mockRun = vitest_1.vi.fn();
const mockGetTask = vitest_1.vi.fn();
vitest_1.vi.mock('../src/db', () => {
    return {
        openReadonly: vitest_1.vi.fn(() => ({
            prepare: vitest_1.vi.fn(() => ({
                get: mockGetTask,
                run: mockRun,
                all: vitest_1.vi.fn().mockReturnValue([]),
            })),
            close: vitest_1.vi.fn(),
        })),
        openReadWrite: vitest_1.vi.fn(() => ({
            prepare: vitest_1.vi.fn(() => ({
                get: mockGetTask,
                run: mockRun,
                all: vitest_1.vi.fn().mockReturnValue([]),
            })),
            close: vitest_1.vi.fn(),
        })),
        getDb: vitest_1.vi.fn(() => ({
            prepare: vitest_1.vi.fn(() => ({
                get: mockGetTask,
                run: mockRun,
                all: vitest_1.vi.fn().mockReturnValue([]),
            })),
            close: vitest_1.vi.fn(),
        })),
    };
});
const app_1 = require("../src/app");
async function setup() {
    const hash = await bcrypt_1.default.hash('testpass', 10);
    process.env.APPROVAL_ADMIN_USER = 'admin';
    process.env.APPROVAL_ADMIN_PASS_HASH = hash;
}
async function getAuthenticatedAgent() {
    await setup();
    const app = (0, app_1.createApp)();
    const agent = supertest_1.default.agent(app);
    const getRes = await agent.get('/login');
    const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
    const csrfToken = csrfMatch?.[1] ?? '';
    await agent
        .post('/login')
        .send(`username=admin&password=testpass&_csrf=${csrfToken}`)
        .set('Content-Type', 'application/x-www-form-urlencoded');
    return { agent, app };
}
(0, vitest_1.describe)('Approve routes', () => {
    (0, vitest_1.beforeEach)(async () => {
        await setup();
        const { failedLogins } = await Promise.resolve().then(() => __importStar(require('../src/auth')));
        failedLogins.clear();
        mockRun.mockClear();
        mockGetTask.mockReset();
    });
    (0, vitest_1.it)('GET /approve without task_id returns 400', async () => {
        const { agent } = await getAuthenticatedAgent();
        const res = await agent.get('/approve');
        (0, vitest_1.expect)(res.status).toBe(400);
    });
    (0, vitest_1.it)('GET /approve unauthenticated redirects to /login', async () => {
        const app = (0, app_1.createApp)();
        const res = await (0, supertest_1.default)(app).get('/approve?task_id=123');
        (0, vitest_1.expect)(res.status).toBe(302);
        (0, vitest_1.expect)(res.headers['location']).toBe('/login');
    });
    (0, vitest_1.it)('POST /approve/confirm without CSRF returns 403', async () => {
        const { agent } = await getAuthenticatedAgent();
        const res = await agent
            .post('/approve/confirm')
            .send('task_id=123&action=approve')
            .set('Content-Type', 'application/x-www-form-urlencoded');
        (0, vitest_1.expect)(res.status).toBe(403);
    });
    (0, vitest_1.it)('POST /approve/confirm with valid CSRF and valid task calls DB update', async () => {
        const mockTask = {
            id: 'test-task-id',
            command: 'ls -la',
            status: 'PENDING',
            created_at: Date.now(),
            expires_at: Date.now() + 600000,
        };
        mockGetTask.mockReturnValue(mockTask);
        const { agent } = await getAuthenticatedAgent();
        // Get CSRF token from approve page
        const approveRes = await agent.get('/approve?task_id=test-task-id');
        const csrfMatch = approveRes.text.match(/name="_csrf" value="([^"]+)"/);
        const csrfToken = csrfMatch?.[1] ?? '';
        const res = await agent
            .post('/approve/confirm')
            .send(`task_id=test-task-id&action=approve&_csrf=${csrfToken}`)
            .set('Content-Type', 'application/x-www-form-urlencoded');
        (0, vitest_1.expect)(res.status).toBe(200);
        (0, vitest_1.expect)(mockRun).toHaveBeenCalled();
    });
});
