import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';

process.env.NODE_ENV = 'test';
import { createApp } from '../src/app';

const mockTasks = Array.from({ length: 150 }, (_, i) => ({
  id: `task-${i}`,
  command: `echo ${i}`,
  status: i % 3 === 0 ? 'PENDING' : i % 3 === 1 ? 'APPROVED' : 'REJECTED',
  created_at: Date.now() - i * 1000,
  expires_at: Date.now() + 600000,
}));

// Mock DB with paginated data
vi.mock('../src/db', () => {
  return {
    openReadonly: () => ({
      prepare: (sql: string) => ({
        get: (...params: unknown[]) => {
          // COUNT query
          if (sql.includes('COUNT')) {
            return { cnt: mockTasks.length };
          }
          // Single task by ID
          const taskId = params[0] as string;
          return mockTasks.find(t => t.id === taskId) ?? undefined;
        },
        all: (...params: unknown[]) => {
          // Paginated list - extract limit and offset from params
          const paramArr = params as number[];
          const limit = paramArr[paramArr.length - 2] ?? 100;
          const offset = paramArr[paramArr.length - 1] ?? 0;
          return mockTasks.slice(offset as number, (offset as number) + (limit as number));
        },
      }),
      close: vi.fn(),
    }),
    openReadWrite: () => ({ prepare: vi.fn(), close: vi.fn() }),
    getDb: () => ({ prepare: vi.fn(), close: vi.fn() }),
  };
});

async function getAuthenticatedAgent() {
  const hash = await bcrypt.hash('testpass', 10);
  process.env.APPROVAL_ADMIN_USER = 'admin';
  process.env.APPROVAL_ADMIN_PASS_HASH = hash;

  const app = createApp();
  const agent = request.agent(app);

  const getRes = await agent.get('/login');
  const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
  const csrfToken = csrfMatch?.[1] ?? '';

  await agent
    .post('/login')
    .send(`username=admin&password=testpass&_csrf=${csrfToken}`)
    .set('Content-Type', 'application/x-www-form-urlencoded');

  return agent;
}

describe('History routes', () => {
  it('GET /history unauthenticated redirects to /login', async () => {
    const app = createApp();
    const res = await request(app).get('/history');
    expect(res.status).toBe(302);
    expect(res.headers['location']).toBe('/login');
  });

  it('GET /history returns paginated results', async () => {
    const agent = await getAuthenticatedAgent();
    const res = await agent.get('/history?page=1');
    expect(res.status).toBe(200);
    const body = res.body as { tasks: unknown[]; pagination: { page: number; pageSize: number; total: number } };
    expect(body.tasks).toHaveLength(100);
    expect(body.pagination.total).toBe(150);
    expect(body.pagination.page).toBe(1);
    expect(body.pagination.pageSize).toBe(100);
  });

  it('GET /history page 2 returns remaining records', async () => {
    const agent = await getAuthenticatedAgent();
    const res = await agent.get('/history?page=2');
    expect(res.status).toBe(200);
    const body = res.body as { tasks: unknown[] };
    expect(body.tasks).toHaveLength(50);
  });

  it('GET /history/:taskId returns single task', async () => {
    const agent = await getAuthenticatedAgent();
    const res = await agent.get('/history/task-0');
    expect(res.status).toBe(200);
    const body = res.body as { id: string };
    expect(body.id).toBe('task-0');
  });

  it('GET /history/:taskId with unknown ID returns 404', async () => {
    const agent = await getAuthenticatedAgent();
    const res = await agent.get('/history/nonexistent');
    expect(res.status).toBe(404);
  });
});
