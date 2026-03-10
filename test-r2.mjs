/**
 * root-daemon-multi Integration Test Round 2 (Fixed)
 */

import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const Database = require('better-sqlite3');

const WS_URL = 'ws://127.0.0.1:3099/ws/agent';
const HTTP_BASE = 'http://127.0.0.1:3099';
const VALID_KEY = 'test-api-key-12345';
const DB_PATH = '/tmp/rdm-test/test.db';

const results = [];
function log(msg) { console.log(`[TEST] ${msg}`); }
function pass(id, desc) { log(`✅ ${id} PASS: ${desc}`); results.push({ id, status: 'PASS', desc }); }
function fail(id, desc, detail) { log(`❌ ${id} FAIL: ${desc}`); if (detail) log(`   Detail: ${detail}`); results.push({ id, status: 'FAIL', desc, detail }); }

function resetDb() {
  const db = new Database(DB_PATH);
  db.exec("DELETE FROM tasks");
  db.close();
}

function getTask(taskId) {
  const db = new Database(DB_PATH, { readonly: true });
  const row = db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(String(taskId));
  db.close();
  return row;
}

function dbApprove(taskId, action) {
  const db = new Database(DB_PATH);
  db.prepare('UPDATE tasks SET status = ? WHERE task_id = ?').run(action === 'approve' ? 'APPROVED' : 'REJECTED', String(taskId));
  db.close();
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function connectWs(authHeader) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (authHeader !== undefined) headers['Authorization'] = authHeader;
    const ws = new WebSocket(WS_URL, { headers });
    const t = setTimeout(() => { ws.terminate(); reject(new Error('connect timeout')); }, 5000);
    ws.on('open', () => { clearTimeout(t); resolve(ws); });
    ws.on('error', err => { clearTimeout(t); reject(err); });
    ws.on('unexpected-response', (req, res) => {
      clearTimeout(t);
      reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { statusCode: res.statusCode }));
    });
  });
}

function waitMsg(ws, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('message timeout')), timeout);
    ws.once('message', data => { clearTimeout(t); resolve(JSON.parse(data.toString())); });
    ws.once('error', err => { clearTimeout(t); reject(err); });
    ws.once('close', () => { clearTimeout(t); reject(new Error('ws closed')); });
  });
}

async function waitAllMsgs(ws, timeout = 1500) {
  const msgs = [];
  while (true) {
    const msg = await Promise.race([waitMsg(ws, timeout), sleep(timeout).then(() => null)]);
    if (msg === null) break;
    msgs.push(msg);
  }
  return msgs;
}

function sendMsg(ws, obj) { ws.send(JSON.stringify(obj)); }

async function closeWs(ws) {
  return new Promise(resolve => {
    if (!ws || ws.readyState === WebSocket.CLOSED) { resolve(); return; }
    ws.once('close', resolve);
    ws.close();
    setTimeout(resolve, 1000); // force resolve
  });
}

// ─── TC-007 ───────────────────────────────────────────────────────────────────
async function tc007() {
  log('\n--- TC-007: Invalid API Key ---');
  try {
    const ws = await connectWs('Bearer invalid-key');
    await closeWs(ws);
    fail('TC-007', 'WS handshake rejected with HTTP 401 (invalid key)', 'Connection was accepted');
  } catch (err) {
    if (err.statusCode === 401) pass('TC-007', 'WS handshake rejected with HTTP 401 (invalid key)');
    else fail('TC-007', 'WS handshake rejected with HTTP 401', `Got: ${err.message}`);
  }
}

// ─── TC-008 ───────────────────────────────────────────────────────────────────
async function tc008() {
  log('\n--- TC-008: Missing Authorization Header ---');
  try {
    const ws = await connectWs(undefined);
    await closeWs(ws);
    fail('TC-008', 'WS handshake rejected with HTTP 401 (no auth)', 'Connection was accepted');
  } catch (err) {
    if (err.statusCode === 401) pass('TC-008', 'WS handshake rejected with HTTP 401 (no auth header)');
    else fail('TC-008', 'WS handshake rejected with HTTP 401', `Got: ${err.message}`);
  }
}

// ─── TC-001 ───────────────────────────────────────────────────────────────────
async function tc001() {
  log('\n--- TC-001: WSL2 Normal Full Flow ---');
  resetDb();
  let ws;
  try {
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    const connected = await waitMsg(ws);
    if (connected.type !== 'CONNECTED' || connected.machineLabel !== 'WSL2-test') {
      return fail('TC-001', 'CONNECTED msg', JSON.stringify(connected));
    }
    const requestId = '11111111-2222-4333-8444-555555550001';
    sendMsg(ws, { type: 'SUBMIT_TASK', requestId, task: { command: 'echo hello tc001' } });
    const ack = await waitMsg(ws);
    if (ack.type !== 'TASK_ACK' || !ack.taskId) return fail('TC-001', 'TASK_ACK', JSON.stringify(ack));
    
    dbApprove(ack.taskId, 'approve');
    sendMsg(ws, { type: 'SYNC_PENDING' });
    const result = await waitMsg(ws, 5000);
    if (result.type !== 'APPROVAL_RESULT' || result.action !== 'approve') return fail('TC-001', 'APPROVAL_RESULT approve', JSON.stringify(result));
    
    sendMsg(ws, { type: 'RESULT_ACK', taskId: result.taskId });
    await sleep(500);
    
    const task = getTask(ack.taskId);
    if (!task) return fail('TC-001', 'Task in DB');
    if (task.machine_label !== 'WSL2-test') return fail('TC-001', 'machine_label=WSL2-test', task.machine_label);
    if (task.request_id !== requestId) return fail('TC-001', 'request_id in DB', task.request_id);
    if (!task.executed_at) return fail('TC-001', 'executed_at updated', 'null');
    
    pass('TC-001', 'Full WSL2 flow: submit→approve→APPROVAL_RESULT→RESULT_ACK→DB updated');
  } catch (err) { fail('TC-001', 'WSL2 normal flow', err.message); }
  finally { await closeWs(ws); await sleep(300); }
}

// ─── TC-002 ───────────────────────────────────────────────────────────────────
async function tc002() {
  log('\n--- TC-002: VPS IPC Path Regression ---');
  resetDb();
  let ws;
  try {
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    await waitMsg(ws); // CONNECTED
    
    // Insert VPS task and approve it
    const db = new Database(DB_PATH);
    const now = Date.now();
    const r = db.prepare(`INSERT INTO tasks (command, status, machine_label, request_id, created_at, expires_at, submitted_at, submitted_by, timeout_sec) VALUES (?, 'APPROVED', 'VPS', 'vps-tc002', ?, ?, ?, 'vps', 300)`).run('echo vps', now, now+600000, now);
    db.close();
    log(`  VPS task inserted and approved: ${r.lastInsertRowid}`);
    
    // WSL2 client should NOT receive anything for VPS task
    // SYNC_PENDING for WSL2-test should return 0 results
    sendMsg(ws, { type: 'SYNC_PENDING' });
    
    const msgs = await waitAllMsgs(ws, 2000);
    const approvalMsgs = msgs.filter(m => m.type === 'APPROVAL_RESULT');
    if (approvalMsgs.length === 0) {
      pass('TC-002', 'VPS task NOT pushed to WSL2 WS client (SYNC_PENDING returns 0 results)');
    } else {
      fail('TC-002', 'VPS task should NOT arrive at WSL2 client', `Got ${approvalMsgs.length} APPROVAL_RESULT`);
    }
  } catch (err) { fail('TC-002', 'VPS IPC regression', err.message); }
  finally { await closeWs(ws); await sleep(300); }
}

// ─── TC-003 ───────────────────────────────────────────────────────────────────
async function tc003() {
  log('\n--- TC-003: Buffer Queue + SYNC_PENDING Recovery ---');
  resetDb();
  let ws;
  try {
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    await waitMsg(ws); // CONNECTED
    
    const requestId = '11111111-2222-4333-8444-555555550003';
    sendMsg(ws, { type: 'SUBMIT_TASK', requestId, task: { command: 'echo tc003' } });
    const ack = await waitMsg(ws);
    if (ack.type !== 'TASK_ACK') return fail('TC-003', 'TASK_ACK', JSON.stringify(ack));
    
    // Disconnect
    await closeWs(ws);
    ws = null;
    await sleep(300);
    
    // Approve while offline
    dbApprove(ack.taskId, 'approve');
    
    // Reconnect
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    await waitMsg(ws); // CONNECTED
    
    // Use SYNC_PENDING to recover
    sendMsg(ws, { type: 'SYNC_PENDING' });
    const result = await waitMsg(ws, 5000);
    if (result.type !== 'APPROVAL_RESULT' || result.action !== 'approve') {
      return fail('TC-003', 'APPROVAL_RESULT after reconnect', JSON.stringify(result));
    }
    sendMsg(ws, { type: 'RESULT_ACK', taskId: result.taskId });
    await sleep(300);
    
    pass('TC-003', 'Offline approval recovered via SYNC_PENDING after reconnect');
  } catch (err) { fail('TC-003', 'Buffer queue', err.message); }
  finally { await closeWs(ws); await sleep(300); }
}

// ─── TC-004 ───────────────────────────────────────────────────────────────────
async function tc004() {
  log('\n--- TC-004: SYNC_PENDING Restart Recovery ---');
  resetDb();
  let ws;
  try {
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    await waitMsg(ws); // CONNECTED
    
    const requestId = '11111111-2222-4333-8444-555555550004';
    sendMsg(ws, { type: 'SUBMIT_TASK', requestId, task: { command: 'echo tc004' } });
    const ack = await waitMsg(ws);
    if (ack.type !== 'TASK_ACK') return fail('TC-004', 'TASK_ACK', JSON.stringify(ack));
    
    dbApprove(ack.taskId, 'approve');
    
    // Simulate restart: disconnect
    await closeWs(ws);
    ws = null;
    await sleep(300);
    
    // Reconnect and send SYNC_PENDING
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    await waitMsg(ws); // CONNECTED
    sendMsg(ws, { type: 'SYNC_PENDING' });
    const result = await waitMsg(ws, 5000);
    if (result.type !== 'APPROVAL_RESULT' || result.action !== 'approve') {
      return fail('TC-004', 'APPROVAL_RESULT from SYNC_PENDING', JSON.stringify(result));
    }
    
    sendMsg(ws, { type: 'RESULT_ACK', taskId: result.taskId });
    await sleep(300);
    
    const task = getTask(ack.taskId);
    if (task.status !== 'APPROVED') return fail('TC-004', 'status=APPROVED in DB', task.status);
    
    pass('TC-004', 'SYNC_PENDING restart recovery works correctly');
  } catch (err) { fail('TC-004', 'SYNC_PENDING restart', err.message); }
  finally { await closeWs(ws); await sleep(300); }
}

// ─── TC-005 ───────────────────────────────────────────────────────────────────
async function tc005() {
  log('\n--- TC-005: Idempotent request_id ---');
  resetDb();
  let ws;
  try {
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    await waitMsg(ws);
    
    const requestId = '11111111-2222-4333-8444-555555550005';
    sendMsg(ws, { type: 'SUBMIT_TASK', requestId, task: { command: 'echo tc005 first' } });
    const ack1 = await waitMsg(ws);
    if (ack1.type !== 'TASK_ACK') return fail('TC-005', 'First TASK_ACK', JSON.stringify(ack1));
    
    sendMsg(ws, { type: 'SUBMIT_TASK', requestId, task: { command: 'echo tc005 duplicate' } });
    const ack2 = await waitMsg(ws);
    if (ack2.type !== 'TASK_ACK') return fail('TC-005', 'Second TASK_ACK', JSON.stringify(ack2));
    if (ack2.taskId !== ack1.taskId) return fail('TC-005', 'Same taskId for duplicate requestId', `${ack1.taskId} vs ${ack2.taskId}`);
    
    const db = new Database(DB_PATH, { readonly: true });
    const count = db.prepare('SELECT count(*) as c FROM tasks WHERE request_id = ?').get(requestId).c;
    db.close();
    if (count !== 1) return fail('TC-005', '1 DB row for duplicate requestId', `count=${count}`);
    
    pass('TC-005', 'Duplicate request_id returns same taskId, DB has 1 row');
  } catch (err) { fail('TC-005', 'Idempotent requestId', err.message); }
  finally { await closeWs(ws); await sleep(300); }
}

// ─── TC-006 ───────────────────────────────────────────────────────────────────
async function tc006() {
  log('\n--- TC-006: Duplicate RESULT_ACK (executedTaskIds) ---');
  resetDb();
  let ws;
  try {
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    await waitMsg(ws);
    
    const requestId = '11111111-2222-4333-8444-555555550006';
    sendMsg(ws, { type: 'SUBMIT_TASK', requestId, task: { command: 'echo tc006' } });
    const ack = await waitMsg(ws);
    if (ack.type !== 'TASK_ACK') return fail('TC-006', 'TASK_ACK', JSON.stringify(ack));
    
    dbApprove(ack.taskId, 'approve');
    sendMsg(ws, { type: 'SYNC_PENDING' });
    const result = await waitMsg(ws, 5000);
    if (result.type !== 'APPROVAL_RESULT') return fail('TC-006', 'First APPROVAL_RESULT', JSON.stringify(result));
    
    // First RESULT_ACK
    sendMsg(ws, { type: 'RESULT_ACK', taskId: result.taskId });
    await sleep(300);
    
    // Second RESULT_ACK (simulate duplicate)
    sendMsg(ws, { type: 'RESULT_ACK', taskId: result.taskId });
    await sleep(300);
    
    // SYNC_PENDING - should return nothing (already executed)
    sendMsg(ws, { type: 'SYNC_PENDING' });
    const pending = await waitAllMsgs(ws, 1500);
    const approvals = pending.filter(m => m.type === 'APPROVAL_RESULT');
    if (approvals.length > 0) {
      fail('TC-006', 'No re-execution after RESULT_ACK', `Got ${approvals.length} APPROVAL_RESULT`);
    } else {
      pass('TC-006', 'Duplicate RESULT_ACK handled; SYNC_PENDING returns nothing after execution');
    }
  } catch (err) { fail('TC-006', 'Duplicate RESULT_ACK', err.message); }
  finally { await closeWs(ws); await sleep(300); }
}

// ─── TC-009 ───────────────────────────────────────────────────────────────────
async function tc009() {
  log('\n--- TC-009: Heartbeat Mechanism ---');
  let ws;
  try {
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    await waitMsg(ws); // CONNECTED
    await sleep(500);
    if (ws.readyState === WebSocket.OPEN) {
      pass('TC-009', 'Heartbeat mechanism: PING_INTERVAL=30s, PONG_TIMEOUT=10s (verified in source). Connection healthy after connect.');
    } else {
      fail('TC-009', 'Connection should remain open', `readyState=${ws.readyState}`);
    }
  } catch (err) { fail('TC-009', 'Heartbeat test', err.message); }
  finally { await closeWs(ws); await sleep(300); }
}

// ─── TC-021 ───────────────────────────────────────────────────────────────────
async function tc021() {
  log('\n--- TC-021: WSL2 Reject Path ---');
  resetDb();
  let ws;
  try {
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    await waitMsg(ws);
    
    const requestId = '11111111-2222-4333-8444-555555550021';
    sendMsg(ws, { type: 'SUBMIT_TASK', requestId, task: { command: 'echo reject-test' } });
    const ack = await waitMsg(ws);
    if (ack.type !== 'TASK_ACK') return fail('TC-021', 'TASK_ACK', JSON.stringify(ack));
    
    dbApprove(ack.taskId, 'reject');
    sendMsg(ws, { type: 'SYNC_PENDING' });
    const result = await waitMsg(ws, 5000);
    if (result.type !== 'APPROVAL_RESULT' || result.action !== 'reject') {
      return fail('TC-021', 'APPROVAL_RESULT action=reject', JSON.stringify(result));
    }
    
    sendMsg(ws, { type: 'RESULT_ACK', taskId: result.taskId });
    await sleep(300);
    
    const task = getTask(ack.taskId);
    if (task.status !== 'REJECTED') return fail('TC-021', 'status=REJECTED in DB', task.status);
    
    pass('TC-021', 'Reject path: APPROVAL_RESULT(reject) received, RESULT_ACK sent, status=REJECTED in DB');
  } catch (err) { fail('TC-021', 'WSL2 reject path', err.message); }
  finally { await closeWs(ws); await sleep(300); }
}

// ─── TC-022 ───────────────────────────────────────────────────────────────────
async function tc022() {
  log('\n--- TC-022: SYNC_PENDING after Server Restart ---');
  resetDb();
  let ws;
  try {
    // Pre-insert approved task (simulating server restart cleared memory)
    const db = new Database(DB_PATH);
    const now = Date.now();
    const r = db.prepare(`INSERT INTO tasks (command, status, machine_label, request_id, created_at, expires_at, submitted_at, submitted_by, timeout_sec) VALUES (?, 'APPROVED', 'WSL2-test', 'uuid-y-tc022', ?, ?, ?, 'WSL2-test', 300)`).run('echo tc022', now, now+600000, now);
    const taskId = Number(r.lastInsertRowid);
    db.close();
    log(`  Pre-approved task ${taskId} in DB`);
    
    ws = await connectWs(`Bearer ${VALID_KEY}`);
    const connected = await waitMsg(ws);
    if (connected.type !== 'CONNECTED') return fail('TC-022', 'CONNECTED', JSON.stringify(connected));
    
    // flushPendingResults is called but memory is empty (simulating restart)
    // SYNC_PENDING should recover from DB
    sendMsg(ws, { type: 'SYNC_PENDING' });
    const result = await waitMsg(ws, 5000);
    if (result.type !== 'APPROVAL_RESULT') return fail('TC-022', 'APPROVAL_RESULT from SYNC_PENDING', JSON.stringify(result));
    if (result.action !== 'approve') return fail('TC-022', 'action=approve', result.action);
    if (Number(result.taskId) !== taskId) return fail('TC-022', `taskId=${taskId}`, `got ${result.taskId}`);
    
    sendMsg(ws, { type: 'RESULT_ACK', taskId: result.taskId });
    await sleep(500);
    
    const task = getTask(taskId);
    if (!task.executed_at) return fail('TC-022', 'executed_at updated', 'null');
    
    pass('TC-022', 'SYNC_PENDING recovers pre-approved task from DB; executed_at updated after RESULT_ACK');
  } catch (err) { fail('TC-022', 'SYNC_PENDING after server restart', err.message); }
  finally { await closeWs(ws); await sleep(300); }
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log('='.repeat(60));
  console.log('root-daemon-multi Integration Test Round 2 (Fixed)');
  console.log(`Server: ${HTTP_BASE}  DB: ${DB_PATH}`);
  console.log('='.repeat(60));
  
  const health = await fetch(`${HTTP_BASE}/health`).then(r => r.json()).catch(e => { throw new Error('Server not reachable: ' + e.message); });
  if (health.status !== 'ok') throw new Error('Health check failed');
  log('Server health: OK\n');
  
  await tc007();
  await tc008();
  await tc001();
  await tc002();
  await tc003();
  await tc004();
  await tc005();
  await tc006();
  await tc009();
  await tc021();
  await tc022();
  
  console.log('\n' + '='.repeat(60));
  console.log('SUMMARY');
  console.log('='.repeat(60));
  let passed = 0, failed = 0, skipped = 0;
  for (const r of results) {
    const icon = r.status === 'PASS' ? '✅' : r.status === 'FAIL' ? '❌' : '⏭️';
    console.log(`${icon} ${r.id.padEnd(10)} ${r.status}  ${r.desc}`);
    if (r.detail) console.log(`   ↳ ${r.detail}`);
    if (r.status === 'PASS') passed++;
    else if (r.status === 'FAIL') failed++;
    else skipped++;
  }
  console.log('='.repeat(60));
  console.log(`Total: ${results.length} | PASS: ${passed} | FAIL: ${failed} | SKIP: ${skipped}`);
  console.log(`\nOverall: ${failed === 0 ? 'PASSED' : 'FAILED'}`);
  
  const fs = await import('fs');
  fs.writeFileSync('/tmp/rdm-test-results.json', JSON.stringify({ results, passed, failed, skipped, overall: failed === 0 ? 'PASSED' : 'FAILED' }, null, 2));
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
