import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';

process.env.NODE_ENV = 'test';

vi.mock('../src/db', () => ({
  openReadonly: () => ({ close: () => {} }),
  openReadWrite: () => ({ close: () => {} }),
  getDb: () => ({ close: () => {} }),
}));

import { createApp } from '../src/app';

async function setup() {
  const hash = await bcrypt.hash('testpass', 10);
  process.env.APPROVAL_ADMIN_USER = 'admin';
  process.env.APPROVAL_ADMIN_PASS_HASH = hash;
}

describe('Rate limiting', () => {
  beforeEach(async () => {
    await setup();
    const { failedLogins } = await import('../src/auth');
    failedLogins.clear();
  });

  it('GET /health returns 200 without auth', async () => {
    const app = createApp();
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('POST /login 5 failures with same IP+username locks account → 429', async () => {
    const { failedLogins } = await import('../src/auth');
    failedLogins.clear();

    const app = createApp();
    const agent = request.agent(app);

    // Simulate 5 failures manually with correct IP
    const { recordFailure, isLocked } = await import('../src/auth');
    // supertest uses 127.0.0.1
    const testIp = '::ffff:127.0.0.1';
    for (let i = 0; i < 5; i++) {
      recordFailure(testIp, 'admin');
    }

    // Now locked
    expect(isLocked(testIp, 'admin')).toBe(true);

    // Next login attempt should get 429
    const getRes = await agent.get('/login');
    const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
    const csrfToken = csrfMatch?.[1] ?? '';

    const res = await agent
      .post('/login')
      .send(`username=admin&password=testpass&_csrf=${csrfToken}`)
      .set('Content-Type', 'application/x-www-form-urlencoded');

    expect(res.status).toBe(429);
  });
});
