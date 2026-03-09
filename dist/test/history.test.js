"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const supertest_1 = __importDefault(require("supertest"));
const bcrypt_1 = __importDefault(require("bcrypt"));
process.env.NODE_ENV = 'test';
const app_1 = require("../src/app");
const mockTasks = Array.from({ length: 150 }, (_, i) => ({
    id: `task-${i}`,
    command: `echo ${i}`,
    status: i % 3 === 0 ? 'PENDING' : i % 3 === 1 ? 'APPROVED' : 'REJECTED',
    created_at: Date.now() - i * 1000,
    expires_at: Date.now() + 600000,
}));
// Mock DB with paginated data
vitest_1.vi.mock('../src/db', () => {
    return {
        openReadonly: () => ({
            prepare: (sql) => ({
                get: (...params) => {
                    // COUNT query
                    if (sql.includes('COUNT')) {
                        return { cnt: mockTasks.length };
                    }
                    // Single task by ID
                    const taskId = params[0];
                    return mockTasks.find(t => t.id === taskId) ?? undefined;
                },
                all: (...params) => {
                    // Paginated list - extract limit and offset from params
                    const paramArr = params;
                    const limit = paramArr[paramArr.length - 2] ?? 100;
                    const offset = paramArr[paramArr.length - 1] ?? 0;
                    return mockTasks.slice(offset, offset + limit);
                },
            }),
            close: vitest_1.vi.fn(),
        }),
        openReadWrite: () => ({ prepare: vitest_1.vi.fn(), close: vitest_1.vi.fn() }),
        getDb: () => ({ prepare: vitest_1.vi.fn(), close: vitest_1.vi.fn() }),
    };
});
async function getAuthenticatedAgent() {
    const hash = await bcrypt_1.default.hash('testpass', 10);
    process.env.APPROVAL_ADMIN_USER = 'admin';
    process.env.APPROVAL_ADMIN_PASS_HASH = hash;
    const app = (0, app_1.createApp)();
    const agent = supertest_1.default.agent(app);
    const getRes = await agent.get('/login');
    const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
    const csrfToken = csrfMatch?.[1] ?? '';
    await agent
        .post('/login')
        .send(`username=admin&password=testpass&_csrf=${csrfToken}`)
        .set('Content-Type', 'application/x-www-form-urlencoded');
    return agent;
}
(0, vitest_1.describe)('History routes', () => {
    (0, vitest_1.it)('GET /history unauthenticated redirects to /login', async () => {
        const app = (0, app_1.createApp)();
        const res = await (0, supertest_1.default)(app).get('/history');
        (0, vitest_1.expect)(res.status).toBe(302);
        (0, vitest_1.expect)(res.headers['location']).toBe('/login');
    });
    (0, vitest_1.it)('GET /history returns paginated results', async () => {
        const agent = await getAuthenticatedAgent();
        const res = await agent.get('/history?page=1');
        (0, vitest_1.expect)(res.status).toBe(200);
        const body = res.body;
        (0, vitest_1.expect)(body.tasks).toHaveLength(100);
        (0, vitest_1.expect)(body.pagination.total).toBe(150);
        (0, vitest_1.expect)(body.pagination.page).toBe(1);
        (0, vitest_1.expect)(body.pagination.pageSize).toBe(100);
    });
    (0, vitest_1.it)('GET /history page 2 returns remaining records', async () => {
        const agent = await getAuthenticatedAgent();
        const res = await agent.get('/history?page=2');
        (0, vitest_1.expect)(res.status).toBe(200);
        const body = res.body;
        (0, vitest_1.expect)(body.tasks).toHaveLength(50);
    });
    (0, vitest_1.it)('GET /history/:taskId returns single task', async () => {
        const agent = await getAuthenticatedAgent();
        const res = await agent.get('/history/task-0');
        (0, vitest_1.expect)(res.status).toBe(200);
        const body = res.body;
        (0, vitest_1.expect)(body.id).toBe('task-0');
    });
    (0, vitest_1.it)('GET /history/:taskId with unknown ID returns 404', async () => {
        const agent = await getAuthenticatedAgent();
        const res = await agent.get('/history/nonexistent');
        (0, vitest_1.expect)(res.status).toBe(404);
    });
});
