import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';

// Set test env before imports
process.env.NODE_ENV = 'test';

const mockRun = vi.fn();
const mockGetTask = vi.fn();

vi.mock('../src/db', () => {
  return {
    openReadonly: vi.fn(() => ({
      prepare: vi.fn(() => ({
        get: mockGetTask,
        run: mockRun,
        all: vi.fn().mockReturnValue([]),
      })),
      close: vi.fn(),
    })),
    openReadWrite: vi.fn(() => ({
      prepare: vi.fn(() => ({
        get: mockGetTask,
        run: mockRun,
        all: vi.fn().mockReturnValue([]),
      })),
      close: vi.fn(),
    })),
    getDb: vi.fn(() => ({
      prepare: vi.fn(() => ({
        get: mockGetTask,
        run: mockRun,
        all: vi.fn().mockReturnValue([]),
      })),
      close: vi.fn(),
    })),
  };
});

import { createApp } from '../src/app';

async function setup() {
  const hash = await bcrypt.hash('testpass', 10);
  process.env.APPROVAL_ADMIN_USER = 'admin';
  process.env.APPROVAL_ADMIN_PASS_HASH = hash;
}

async function getAuthenticatedAgent() {
  await setup();
  const app = createApp();
  const agent = request.agent(app);

  const getRes = await agent.get('/login');
  const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
  const csrfToken = csrfMatch?.[1] ?? '';

  await agent
    .post('/login')
    .send(`username=admin&password=testpass&_csrf=${csrfToken}`)
    .set('Content-Type', 'application/x-www-form-urlencoded');

  return { agent, app };
}

describe('Approve routes', () => {
  beforeEach(async () => {
    await setup();
    const { failedLogins } = await import('../src/auth');
    failedLogins.clear();
    mockRun.mockClear();
    mockGetTask.mockReset();
  });

  it('GET /approve without task_id returns 400', async () => {
    const { agent } = await getAuthenticatedAgent();
    const res = await agent.get('/approve');
    expect(res.status).toBe(400);
  });

  it('GET /approve unauthenticated redirects to /login', async () => {
    const app = createApp();
    const res = await request(app).get('/approve?task_id=123');
    expect(res.status).toBe(302);
    expect(res.headers['location']).toBe('/login');
  });

  it('POST /approve/confirm without CSRF returns 403', async () => {
    const { agent } = await getAuthenticatedAgent();
    const res = await agent
      .post('/approve/confirm')
      .send('task_id=123&action=approve')
      .set('Content-Type', 'application/x-www-form-urlencoded');
    expect(res.status).toBe(403);
  });

  it('POST /approve/confirm with valid CSRF and valid task calls DB update', async () => {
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

    expect(res.status).toBe(200);
    expect(mockRun).toHaveBeenCalled();
  });
});
