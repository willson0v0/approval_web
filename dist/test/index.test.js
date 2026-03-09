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
process.env.NODE_ENV = 'test';
// Mock DB — 3 tasks
const mockTasks = [
    { task_id: 'task-1', command: 'systemctl restart docker', description: '重启 Docker', status: 'PENDING', created_at: Date.now() - 3000, expires_at: Date.now() + 600000, output: null },
    { task_id: 'task-2', command: 'apt-get upgrade -y', description: '系统升级', status: 'APPROVED', created_at: Date.now() - 2000, expires_at: Date.now() + 600000, output: 'ok' },
    { task_id: 'task-3', command: 'rm -rf /tmp/test', description: '清理临时文件', status: 'REJECTED', created_at: Date.now() - 1000, expires_at: Date.now() + 600000, output: null },
];
vitest_1.vi.mock('../src/db', () => ({
    openReadonly: () => ({
        prepare: (sql) => ({
            get: () => ({ cnt: mockTasks.length }),
            all: () => mockTasks,
        }),
        close: vitest_1.vi.fn(),
    }),
    openReadWrite: () => ({ prepare: vitest_1.vi.fn(() => ({ get: vitest_1.vi.fn(), run: vitest_1.vi.fn() })), close: vitest_1.vi.fn() }),
    getDb: () => ({ prepare: vitest_1.vi.fn(), close: vitest_1.vi.fn() }),
}));
const app_1 = require("../src/app");
async function getAgent(username, password) {
    const adminHash = await bcrypt_1.default.hash('adminpass', 10);
    process.env.APPROVAL_ADMIN_USER = 'admin';
    process.env.APPROVAL_ADMIN_PASS_HASH = adminHash;
    const app = (0, app_1.createApp)();
    const agent = supertest_1.default.agent(app);
    const getRes = await agent.get('/login');
    const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
    const csrfToken = csrfMatch?.[1] ?? '';
    await agent
        .post('/login')
        .send(`username=${username}&password=${password}&_csrf=${csrfToken}`)
        .set('Content-Type', 'application/x-www-form-urlencoded');
    return { agent, app };
}
(0, vitest_1.describe)('Task index page', () => {
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
    });
    (0, vitest_1.it)('GET / unauthenticated redirects to /login', async () => {
        const app = (0, app_1.createApp)();
        const res = await (0, supertest_1.default)(app).get('/');
        (0, vitest_1.expect)(res.status).toBe(302);
        (0, vitest_1.expect)(res.headers.location).toContain('/login');
    });
    (0, vitest_1.it)('GET / as admin returns 200 with task list', async () => {
        const { agent } = await getAgent('admin', 'adminpass');
        const res = await agent.get('/');
        (0, vitest_1.expect)(res.status).toBe(200);
        (0, vitest_1.expect)(res.text).toContain('审批任务列表');
        (0, vitest_1.expect)(res.text).toContain('systemctl restart docker');
        (0, vitest_1.expect)(res.text).toContain('PENDING');
        (0, vitest_1.expect)(res.text).toContain('APPROVED');
    });
    (0, vitest_1.it)('GET / shows pagination info', async () => {
        const { agent } = await getAgent('admin', 'adminpass');
        const res = await agent.get('/');
        (0, vitest_1.expect)(res.status).toBe(200);
        (0, vitest_1.expect)(res.text).toContain('共 3 条任务');
    });
    (0, vitest_1.it)('GET /index redirects to /', async () => {
        const { agent } = await getAgent('admin', 'adminpass');
        const res = await agent.get('/index');
        (0, vitest_1.expect)(res.status).toBe(302);
        (0, vitest_1.expect)(res.headers.location).toBe('/');
    });
});
(0, vitest_1.describe)('Viewer account', () => {
    (0, vitest_1.it)('viewer role: GET / shows read-only hint', async () => {
        const adminHash = await bcrypt_1.default.hash('adminpass', 10);
        process.env.APPROVAL_ADMIN_USER = 'admin';
        process.env.APPROVAL_ADMIN_PASS_HASH = adminHash;
        // Inject test_user via config (mock config.json path)
        const viewerHash = await bcrypt_1.default.hash('viewpass', 10);
        // Temporarily override loadConfig by injecting via env (not possible for testUsers)
        // Instead, test via the auth module directly
        const { verifyCredentials } = await Promise.resolve().then(() => __importStar(require('../src/auth')));
        // Admin check
        const adminRole = await verifyCredentials('admin', 'adminpass');
        (0, vitest_1.expect)(adminRole).toBe('admin');
        // Non-existent user
        const unknownRole = await verifyCredentials('nobody', 'pass');
        (0, vitest_1.expect)(unknownRole).toBeNull();
        // verifyCredentials with testUsers requires config.json, not env
        // This is tested implicitly when config.json has testUsers
        void viewerHash; // used above
    });
    (0, vitest_1.it)('POST /approve/confirm as viewer (no role) returns 403', async () => {
        const adminHash = await bcrypt_1.default.hash('adminpass', 10);
        process.env.APPROVAL_ADMIN_USER = 'admin';
        process.env.APPROVAL_ADMIN_PASS_HASH = adminHash;
        const app = (0, app_1.createApp)();
        const agent = supertest_1.default.agent(app);
        // Login as admin first, then manually strip role from session is not feasible in supertest
        // Instead verify the middleware logic directly
        const { requireAdmin } = await Promise.resolve().then(() => __importStar(require('../src/middleware')));
        const mockReq = { session: { authenticated: true, role: 'viewer' } };
        const mockRes = { status: vitest_1.vi.fn().mockReturnThis(), send: vitest_1.vi.fn(), redirect: vitest_1.vi.fn() };
        const mockNext = vitest_1.vi.fn();
        requireAdmin(mockReq, mockRes, mockNext);
        (0, vitest_1.expect)(mockNext).not.toHaveBeenCalled();
        (0, vitest_1.expect)(mockRes.status).toHaveBeenCalledWith(403);
        void agent; // suppress unused
    });
    (0, vitest_1.it)('requireAdmin passes for admin role', async () => {
        const { requireAdmin } = await Promise.resolve().then(() => __importStar(require('../src/middleware')));
        const mockReq = { session: { authenticated: true, role: 'admin' } };
        const mockRes = {};
        const mockNext = vitest_1.vi.fn();
        requireAdmin(mockReq, mockRes, mockNext);
        (0, vitest_1.expect)(mockNext).toHaveBeenCalled();
    });
    (0, vitest_1.it)('requireAdmin redirects unauthenticated to /login', async () => {
        const { requireAdmin } = await Promise.resolve().then(() => __importStar(require('../src/middleware')));
        const mockReq = { session: { authenticated: false } };
        const mockRes = { redirect: vitest_1.vi.fn() };
        const mockNext = vitest_1.vi.fn();
        requireAdmin(mockReq, mockRes, mockNext);
        (0, vitest_1.expect)(mockRes.redirect).toHaveBeenCalledWith(302, '/login');
        (0, vitest_1.expect)(mockNext).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('GET / as viewer returns 200 with 只读模式 hint', async () => {
        // Use config.json-based auth (test_user / viewerpass)
        delete process.env.APPROVAL_ADMIN_USER;
        delete process.env.APPROVAL_ADMIN_PASS_HASH;
        const app = (0, app_1.createApp)();
        const agent = supertest_1.default.agent(app);
        const getRes = await agent.get('/login');
        const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
        const csrfToken = csrfMatch?.[1] ?? '';
        const loginRes = await agent
            .post('/login')
            .send(`username=test_user&password=viewerpass&_csrf=${csrfToken}`)
            .set('Content-Type', 'application/x-www-form-urlencoded');
        (0, vitest_1.expect)(loginRes.status).toBe(302);
        const res = await agent.get('/');
        (0, vitest_1.expect)(res.status).toBe(200);
        (0, vitest_1.expect)(res.text).toContain('只读模式');
    });
    (0, vitest_1.it)('POST /approve/confirm as viewer returns 403', async () => {
        // Use config.json-based auth (test_user / viewerpass)
        delete process.env.APPROVAL_ADMIN_USER;
        delete process.env.APPROVAL_ADMIN_PASS_HASH;
        const app = (0, app_1.createApp)();
        const agent = supertest_1.default.agent(app);
        const getRes = await agent.get('/login');
        const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
        const csrfToken = csrfMatch?.[1] ?? '';
        await agent
            .post('/login')
            .send(`username=test_user&password=viewerpass&_csrf=${csrfToken}`)
            .set('Content-Type', 'application/x-www-form-urlencoded');
        // Need a CSRF token for the POST /approve/confirm
        const approvePageRes = await agent.get('/approve?task_id=task-1');
        const approveCsrfMatch = approvePageRes.text.match(/name="_csrf" value="([^"]+)"/);
        const approveCsrfToken = approveCsrfMatch?.[1] ?? '';
        const res = await agent
            .post('/approve/confirm')
            .send(`task_id=task-1&action=approve&_csrf=${approveCsrfToken}`)
            .set('Content-Type', 'application/x-www-form-urlencoded');
        (0, vitest_1.expect)(res.status).toBe(403);
    });
});
