import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';

process.env.NODE_ENV = 'test';

const mockGetTask = vi.fn();

vi.mock('../src/db', () => ({
  openReadonly: vi.fn(() => ({
    prepare: vi.fn(() => ({
      get: mockGetTask,
      all: vi.fn().mockReturnValue([]),
    })),
    close: vi.fn(),
  })),
  openReadWrite: vi.fn(() => ({
    prepare: vi.fn(() => ({ get: mockGetTask, all: vi.fn().mockReturnValue([]) })),
    close: vi.fn(),
  })),
}));

import { createApp } from '../src/app';

const VALID_TASK_ID = '90026c5d-be50-48db-ab09-e86a90d85921';
const mockTask = {
  task_id: VALID_TASK_ID,
  command: 'echo root',
  description: 'test task',
  status: 'DONE',
  exit_code: 0,
  created_at: Date.now(),
  log_file: null,
  stdout_snippet: 'root\n',
  stderr_snippet: null,
};

async function getAuthenticatedAgent() {
  const hash = await bcrypt.hash('testpass', 10);
  process.env.APPROVAL_ADMIN_USER = 'admin';
  process.env.APPROVAL_ADMIN_PASS_HASH = hash;
  const app = createApp();
  const agent = request.agent(app);
  const getRes = await agent.get('/login');
  const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
  const csrfToken = csrfMatch?.[1] ?? '';
  await agent.post('/login')
    .send(`username=admin&password=testpass&_csrf=${csrfToken}`)
    .set('Content-Type', 'application/x-www-form-urlencoded');
  return agent;
}

describe('Result route', () => {
  beforeEach(() => {
    mockGetTask.mockReset();
  });

  it('unauthenticated → 302 to /login', async () => {
    const hash = await bcrypt.hash('testpass', 10);
    process.env.APPROVAL_ADMIN_USER = 'admin';
    process.env.APPROVAL_ADMIN_PASS_HASH = hash;
    const app = createApp();
    const res = await request(app).get(`/result/${VALID_TASK_ID}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain('/login');
  });

  it('invalid UUID → 400', async () => {
    const agent = await getAuthenticatedAgent();
    const res = await agent.get('/result/invalid-id');
    expect(res.status).toBe(400);
  });

  it('unknown UUID → 404', async () => {
    mockGetTask.mockReturnValue(undefined);
    const agent = await getAuthenticatedAgent();
    const res = await agent.get('/result/00000000-0000-0000-0000-000000000000');
    expect(res.status).toBe(404);
  });

  it('existing DONE task without log_file → 200 with snippet fallback', async () => {
    mockGetTask.mockReturnValue(mockTask);
    const agent = await getAuthenticatedAgent();
    const res = await agent.get(`/result/${VALID_TASK_ID}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('DONE');
    expect(res.text).toContain('root');
  });

  it('path traversal attempt → 400', async () => {
    const agent = await getAuthenticatedAgent();
    const res = await agent.get('/result/../etc/passwd');
    // Either 400 or 404 is acceptable, but not 200
    expect(res.status).not.toBe(200);
  });
});
