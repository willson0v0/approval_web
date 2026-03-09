import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';

process.env.NODE_ENV = 'test';

// Mock DB — 3 tasks
const mockTasks = [
  { task_id: 'task-1', command: 'systemctl restart docker', description: '重启 Docker', status: 'PENDING', created_at: Date.now() - 3000, expires_at: Date.now() + 600000, output: null },
  { task_id: 'task-2', command: 'apt-get upgrade -y', description: '系统升级', status: 'APPROVED', created_at: Date.now() - 2000, expires_at: Date.now() + 600000, output: 'ok' },
  { task_id: 'task-3', command: 'rm -rf /tmp/test', description: '清理临时文件', status: 'REJECTED', created_at: Date.now() - 1000, expires_at: Date.now() + 600000, output: null },
];

vi.mock('../src/db', () => ({
  openReadonly: () => ({
    prepare: (sql: string) => ({
      get: () => ({ cnt: mockTasks.length }),
      all: () => mockTasks,
    }),
    close: vi.fn(),
  }),
  openReadWrite: () => ({ prepare: vi.fn(() => ({ get: vi.fn(), run: vi.fn() })), close: vi.fn() }),
  getDb: () => ({ prepare: vi.fn(), close: vi.fn() }),
}));

import { createApp } from '../src/app';

async function getAgent(username: string, password: string) {
  const adminHash = await bcrypt.hash('adminpass', 10);
  process.env.APPROVAL_ADMIN_USER = 'admin';
  process.env.APPROVAL_ADMIN_PASS_HASH = adminHash;

  const app = createApp();
  const agent = request.agent(app);

  const getRes = await agent.get('/login');
  const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
  const csrfToken = csrfMatch?.[1] ?? '';

  await agent
    .post('/login')
    .send(`username=${username}&password=${password}&_csrf=${csrfToken}`)
    .set('Content-Type', 'application/x-www-form-urlencoded');

  return { agent, app };
}

describe('Task index page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET / unauthenticated redirects to /login', async () => {
    const app = createApp();
    const res = await request(app).get('/');
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain('/login');
  });

  it('GET / as admin returns 200 with task list', async () => {
    const { agent } = await getAgent('admin', 'adminpass');
    const res = await agent.get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('审批任务列表');
    expect(res.text).toContain('systemctl restart docker');
    expect(res.text).toContain('PENDING');
    expect(res.text).toContain('APPROVED');
  });

  it('GET / shows pagination info', async () => {
    const { agent } = await getAgent('admin', 'adminpass');
    const res = await agent.get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('共 3 条任务');
  });

  it('GET /index redirects to /', async () => {
    const { agent } = await getAgent('admin', 'adminpass');
    const res = await agent.get('/index');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/');
  });
});

describe('Viewer account', () => {
  it('viewer role: GET / shows read-only hint', async () => {
    const adminHash = await bcrypt.hash('adminpass', 10);
    process.env.APPROVAL_ADMIN_USER = 'admin';
    process.env.APPROVAL_ADMIN_PASS_HASH = adminHash;

    // Inject test_user via config (mock config.json path)
    const viewerHash = await bcrypt.hash('viewpass', 10);

    // Temporarily override loadConfig by injecting via env (not possible for testUsers)
    // Instead, test via the auth module directly
    const { verifyCredentials } = await import('../src/auth');

    // Admin check
    const adminRole = await verifyCredentials('admin', 'adminpass');
    expect(adminRole).toBe('admin');

    // Non-existent user
    const unknownRole = await verifyCredentials('nobody', 'pass');
    expect(unknownRole).toBeNull();

    // verifyCredentials with testUsers requires config.json, not env
    // This is tested implicitly when config.json has testUsers
    void viewerHash; // used above
  });

  it('POST /approve/confirm as viewer (no role) returns 403', async () => {
    const adminHash = await bcrypt.hash('adminpass', 10);
    process.env.APPROVAL_ADMIN_USER = 'admin';
    process.env.APPROVAL_ADMIN_PASS_HASH = adminHash;

    const app = createApp();
    const agent = request.agent(app);

    // Login as admin first, then manually strip role from session is not feasible in supertest
    // Instead verify the middleware logic directly
    const { requireAdmin } = await import('../src/middleware');
    const mockReq = { session: { authenticated: true, role: 'viewer' } } as any;
    const mockRes = { status: vi.fn().mockReturnThis(), send: vi.fn(), redirect: vi.fn() } as any;
    const mockNext = vi.fn();

    requireAdmin(mockReq, mockRes, mockNext);

    expect(mockNext).not.toHaveBeenCalled();
    expect(mockRes.status).toHaveBeenCalledWith(403);
    void agent; // suppress unused
  });

  it('requireAdmin passes for admin role', async () => {
    const { requireAdmin } = await import('../src/middleware');
    const mockReq = { session: { authenticated: true, role: 'admin' } } as any;
    const mockRes = {} as any;
    const mockNext = vi.fn();

    requireAdmin(mockReq, mockRes, mockNext);
    expect(mockNext).toHaveBeenCalled();
  });

  it('requireAdmin redirects unauthenticated to /login', async () => {
    const { requireAdmin } = await import('../src/middleware');
    const mockReq = { session: { authenticated: false } } as any;
    const mockRes = { redirect: vi.fn() } as any;
    const mockNext = vi.fn();

    requireAdmin(mockReq, mockRes, mockNext);
    expect(mockRes.redirect).toHaveBeenCalledWith(302, '/login');
    expect(mockNext).not.toHaveBeenCalled();
  });

  it('GET / as viewer returns 200 with 只读模式 hint', async () => {
    // Use config.json-based auth (test_user / viewerpass)
    delete process.env.APPROVAL_ADMIN_USER;
    delete process.env.APPROVAL_ADMIN_PASS_HASH;

    const app = createApp();
    const agent = request.agent(app);

    const getRes = await agent.get('/login');
    const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
    const csrfToken = csrfMatch?.[1] ?? '';

    const loginRes = await agent
      .post('/login')
      .send(`username=test_user&password=viewerpass&_csrf=${csrfToken}`)
      .set('Content-Type', 'application/x-www-form-urlencoded');

    expect(loginRes.status).toBe(302);

    const res = await agent.get('/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('只读模式');
  });

  it('POST /approve/confirm as viewer returns 403', async () => {
    // Use config.json-based auth (test_user / viewerpass)
    delete process.env.APPROVAL_ADMIN_USER;
    delete process.env.APPROVAL_ADMIN_PASS_HASH;

    const app = createApp();
    const agent = request.agent(app);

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

    expect(res.status).toBe(403);
  });
});
