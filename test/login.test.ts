import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';

// Must set NODE_ENV before imports that use it
process.env.NODE_ENV = 'test';

// Mock DB to avoid needing real SQLite
vi.mock('../src/db', () => ({
  openReadonly: () => ({ close: () => {} }),
  openReadWrite: () => ({ close: () => {} }),
  getDb: () => ({ close: () => {} }),
}));

// Mock credentials
const ADMIN_PASS = 'testpassword123';
let passHash: string;

import { createApp } from '../src/app';

async function setup() {
  passHash = await bcrypt.hash(ADMIN_PASS, 10);
  process.env.APPROVAL_ADMIN_USER = 'admin';
  process.env.APPROVAL_ADMIN_PASS_HASH = passHash;
}

describe('Login routes', () => {
  beforeEach(async () => {
    await setup();
    // Reset failed logins
    const { failedLogins } = await import('../src/auth');
    failedLogins.clear();
  });

  it('GET /login returns 200 with login form', async () => {
    const app = createApp();
    const res = await request(app).get('/login');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<form');
    expect(res.text).toContain('_csrf');
  });

  it('POST /login with correct credentials redirects to /', async () => {
    const app = createApp();
    // First get CSRF token
    const getRes = await request(app).get('/login');
    const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
    const csrfToken = csrfMatch?.[1] ?? '';
    const cookie = getRes.headers['set-cookie'];

    const res = await request(app)
      .post('/login')
      .set('Cookie', cookie)
      .send(`username=admin&password=${ADMIN_PASS}&_csrf=${csrfToken}`)
      .set('Content-Type', 'application/x-www-form-urlencoded');

    expect(res.status).toBe(302);
    expect(res.headers['location']).toBe('/');
  });

  it('POST /login with wrong credentials returns 401', async () => {
    const app = createApp();
    const getRes = await request(app).get('/login');
    const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
    const csrfToken = csrfMatch?.[1] ?? '';
    const cookie = getRes.headers['set-cookie'];

    const res = await request(app)
      .post('/login')
      .set('Cookie', cookie)
      .send(`username=admin&password=wrongpassword&_csrf=${csrfToken}`)
      .set('Content-Type', 'application/x-www-form-urlencoded');

    expect(res.status).toBe(401);
  });

  it('Unauthenticated request to /approve redirects to /login', async () => {
    const app = createApp();
    const res = await request(app).get('/approve?task_id=test');
    expect(res.status).toBe(302);
    expect(res.headers['location']).toBe('/login');
  });

  it('POST /logout destroys session and redirects to /login', async () => {
    const app = createApp();
    // Login first
    const getRes = await request(app).get('/login');
    const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
    const csrfToken = csrfMatch?.[1] ?? '';
    const cookie = getRes.headers['set-cookie'];

    const loginRes = await request(app)
      .post('/login')
      .set('Cookie', cookie)
      .send(`username=admin&password=${ADMIN_PASS}&_csrf=${csrfToken}`)
      .set('Content-Type', 'application/x-www-form-urlencoded');

    const sessionCookie = loginRes.headers['set-cookie'];

    // Get a new CSRF token for logout
    const approveGetRes = await request(app)
      .get('/login')
      .set('Cookie', sessionCookie);
    const csrfMatch2 = approveGetRes.text.match(/name="_csrf" value="([^"]+)"/);
    const csrfToken2 = csrfMatch2?.[1] ?? '';

    const logoutRes = await request(app)
      .post('/logout')
      .set('Cookie', sessionCookie)
      .send(`_csrf=${csrfToken2}`)
      .set('Content-Type', 'application/x-www-form-urlencoded');

    expect(logoutRes.status).toBe(302);
    expect(logoutRes.headers['location']).toBe('/login');
  });
});
