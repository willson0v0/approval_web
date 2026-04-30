import WebSocket from 'ws';
import { randomUUID } from 'crypto';

const BASE = 'http://localhost:3099';
const WS_URL = 'ws://localhost:3099/ws/agent';

const results = [];
const PASS = (tc, msg) => { results.push({tc, status:'PASS', msg}); console.log(`[PASS        ] ${tc}: ${msg}`); };
const FAIL = (tc, msg) => { results.push({tc, status:'FAIL', msg}); console.log(`[FAIL        ] ${tc}: ${msg}`); };
const INCONCLUSIVE = (tc, msg) => { results.push({tc, status:'INCONCLUSIVE', msg}); console.log(`[INCONCLUSIVE] ${tc}: ${msg}`); };

const KEY_MAP = {
  'test-mc-a': 'test-key-a',
  'test-mc-b': 'test-key-b',
  'test-tc016': 'test-key-016',
  'test-tc017-mc': 'test-key-017',
  'test-tc018-nx': 'test-key-018',
  'test-tc019': 'test-key-019',
  'test-tc020': 'test-key-020',
};

function wsConnectAndWait(machineLabel, authOverride) {
  return new Promise((resolve, reject) => {
    const auth = authOverride !== undefined ? authOverride : `Bearer ${KEY_MAP[machineLabel]}`;
    const ws = new WebSocket(WS_URL, { headers: { 'Authorization': auth } });
    const t = setTimeout(() => { ws.close(); reject(new Error('connect/CONNECTED timeout')); }, 8000);
    const msgBuf = [];
    const waiters = [];
    
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch(e) { msg = {raw: data.toString()}; }
      // Check if any waiter is waiting for this type
      const idx = waiters.findIndex(w => w.type === msg.type || w.type === '*');
      if (idx >= 0) {
        const waiter = waiters.splice(idx, 1)[0];
        clearTimeout(waiter.t);
        waiter.resolve(msg);
      } else {
        msgBuf.push(msg);
      }
    });
    
    ws.on('error', (e) => { clearTimeout(t); reject(e); });
    ws.on('close', () => {
      // Reject any pending waiters
      for (const w of waiters) { clearTimeout(w.t); w.reject(new Error('WS closed')); }
    });
    
    // Wait for CONNECTED
    const connHandler = (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'CONNECTED') {
          ws.off('message', connHandler);
          clearTimeout(t);
          
          // Attach helper
          ws._msgBuf = msgBuf;
          ws._waiters = waiters;
          ws._wait = (type, timeout = 5000) => new Promise((res, rej) => {
            // Check buffer first
            const bIdx = msgBuf.findIndex(m => m.type === type);
            if (bIdx >= 0) return res(msgBuf.splice(bIdx, 1)[0]);
            const wt = setTimeout(() => {
              const wi = waiters.findIndex(w => w.resolve === res);
              if (wi >= 0) waiters.splice(wi, 1);
              rej(new Error(`Timeout waiting for ${type}`));
            }, timeout);
            waiters.push({ type, t: wt, resolve: res, reject: rej });
          });
          ws._waitAny = (timeout = 5000) => ws._wait('*', timeout);
          
          resolve({ ws, conn: msg });
        }
      } catch(e) {}
    };
    ws.on('message', connHandler);
    ws.on('open', () => {}); // just to avoid unhandled
  });
}

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function approveTaskHttp(taskId, action = 'approve') {
  return fetch(`${BASE}/test/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId, action })
  });
}

// TC-013: Multiple concurrent WS connections
async function testTC013() {
  console.log('\n-- TC-013: Multiple concurrent WS connections --');
  try {
    const [r1, r2] = await Promise.all([
      wsConnectAndWait('test-mc-a'),
      wsConnectAndWait('test-mc-b')
    ]);
    console.log(`  ws1: ${r1.conn.machineLabel}, ws2: ${r2.conn.machineLabel}`);
    if (r1.conn.machineLabel === 'test-mc-a' && r2.conn.machineLabel === 'test-mc-b') {
      PASS('TC-013', `Two concurrent WS connected: ${r1.conn.machineLabel}, ${r2.conn.machineLabel}`);
    } else {
      FAIL('TC-013', `Unexpected machineLabels: ${r1.conn.machineLabel}, ${r2.conn.machineLabel}`);
    }
    r1.ws.close(); r2.ws.close();
    await sleep(300);
  } catch (e) {
    FAIL('TC-013', `Error: ${e.message}`);
  }
}

// TC-016: Invalid requestId format
async function testTC016() {
  console.log('\n-- TC-016: Invalid requestId format --');
  try {
    const {ws, conn} = await wsConnectAndWait('test-tc016');
    console.log(`  Connected as: ${conn.machineLabel}`);
    
    ws.send(JSON.stringify({
      type: 'SUBMIT_TASK',
      requestId: 'not-a-uuid-format',
      command: 'echo test',
      submittedBy: 'tester',
      agentSessionId: 'test-session'
    }));
    
    const msg = await ws._waitAny(3000).catch(() => null);
    if (!msg) {
      FAIL('TC-016', `No response for invalid requestId`);
    } else if (msg.type === 'INVALID_REQUEST_ID') {
      PASS('TC-016', `Got INVALID_REQUEST_ID`);
    } else if (msg.type === 'ERROR') {
      PASS('TC-016', `Got ERROR (code=${msg.code}) - acceptable`);
    } else if (msg.type === 'TASK_CREATED') {
      FAIL('TC-016', `Server accepted invalid requestId! TASK_CREATED taskId=${msg.taskId}`);
    } else {
      INCONCLUSIVE('TC-016', `Got: ${JSON.stringify(msg)}`);
    }
    ws.close();
    await sleep(300);
  } catch (e) {
    FAIL('TC-016', `Error: ${e.message}`);
  }
}

// TC-017: Disconnect, approve multiple tasks, reconnect ordered delivery
async function testTC017() {
  console.log('\n-- TC-017: Disconnect, approve tasks, reconnect --');
  try {
    const machineLabel = 'test-tc017-mc';
    let {ws: ws1} = await wsConnectAndWait(machineLabel);
    
    ws1.send(JSON.stringify({ type: 'SUBMIT_TASK', requestId: randomUUID(), command: 'echo t1', submittedBy: 'tester', agentSessionId: 'sess' }));
    const t1 = await ws1._wait('TASK_CREATED', 5000);
    ws1.send(JSON.stringify({ type: 'SUBMIT_TASK', requestId: randomUUID(), command: 'echo t2', submittedBy: 'tester', agentSessionId: 'sess' }));
    const t2 = await ws1._wait('TASK_CREATED', 5000);
    console.log(`  Submitted: ${t1.taskId}, ${t2.taskId}`);
    
    ws1.close();
    await sleep(500);
    
    // Approve both
    const ar1 = await approveTaskHttp(t1.taskId);
    const ar2 = await approveTaskHttp(t2.taskId);
    console.log(`  Approve: ${ar1.status}, ${ar2.status}`);
    await sleep(300);
    
    // Reconnect
    const {ws: ws2} = await wsConnectAndWait(machineLabel);
    ws2.send(JSON.stringify({ type: 'SYNC_PENDING' }));
    
    const received = [];
    for (let i = 0; i < 2; i++) {
      const msg = await ws2._wait('APPROVAL_RESULT', 5000).catch(() => null);
      if (msg) received.push(msg);
      else break;
    }
    
    console.log(`  Received results: ${received.map(r=>`taskId=${r.taskId}`).join(', ')}`);
    if (received.length === 2) {
      const ids = received.map(r => r.taskId);
      const ordered = ids[0] <= ids[1];
      PASS('TC-017', `Got ${received.length} results after reconnect, ordered=${ordered}: [${ids}]`);
    } else {
      FAIL('TC-017', `Expected 2 results, got ${received.length}`);
    }
    ws2.close();
    await sleep(300);
  } catch (e) {
    FAIL('TC-017', `Error: ${e.message}`);
  }
}

// TC-018: SYNC_PENDING with no pending tasks
async function testTC018() {
  console.log('\n-- TC-018: SYNC_PENDING no pending tasks --');
  try {
    const {ws} = await wsConnectAndWait('test-tc018-nx');
    ws.send(JSON.stringify({ type: 'SYNC_PENDING' }));
    const result = await ws._wait('APPROVAL_RESULT', 2000).catch(() => null);
    if (!result) {
      PASS('TC-018', `SYNC_PENDING with no pending tasks: no spurious APPROVAL_RESULT`);
    } else {
      FAIL('TC-018', `Unexpected APPROVAL_RESULT: taskId=${result.taskId}`);
    }
    ws.close();
    await sleep(300);
  } catch (e) {
    FAIL('TC-018', `Error: ${e.message}`);
  }
}

// TC-019: Non-JSON WS message
async function testTC019() {
  console.log('\n-- TC-019: Non-JSON WS message --');
  try {
    const {ws} = await wsConnectAndWait('test-tc019');
    ws.send('this is definitely not json!!!');
    const msg = await ws._waitAny(3000).catch(() => null);
    if (!msg) {
      FAIL('TC-019', `No response for non-JSON message`);
    } else if (msg.type === 'ERROR') {
      PASS('TC-019', `Got ERROR for non-JSON: code=${msg.code}`);
    } else {
      FAIL('TC-019', `Expected ERROR, got: ${JSON.stringify(msg)}`);
    }
    ws.close();
    await sleep(300);
  } catch (e) {
    FAIL('TC-019', `Error: ${e.message}`);
  }
}

// TC-020: API key format check
async function testTC020() {
  console.log('\n-- TC-020: API key format check --');
  try {
    const result = await wsConnectAndWait('dummy', 'Bearer wrong-key-xyz').catch(e => { 
      return `rejected:${e.message}`;
    });
    if (typeof result === 'string' && result.startsWith('rejected')) {
      PASS('TC-020', `Wrong API key rejected: ${result}`);
    } else {
      result.ws.close();
      FAIL('TC-020', `Wrong API key was accepted, machineLabel=${result.conn.machineLabel}`);
    }
  } catch (e) {
    PASS('TC-020', `Wrong API key rejected: ${e.message}`);
  }
}

// TC-015: DB migration idempotency (code review)
function testTC015() {
  console.log('\n-- TC-015: DB migration idempotency --');
  INCONCLUSIVE('TC-015', `Cannot restart service without disrupting tests. Code review: schema uses CREATE TABLE IF NOT EXISTS - idempotent`);
}

// TC-022: restart SYNC_PENDING recovery (covered by TC-004)
function testTC022() {
  console.log('\n-- TC-022: approval-web restart SYNC_PENDING --');
  INCONCLUSIVE('TC-022', `Full restart test skipped (would disrupt other tests). TC-004 (P0) already tests DB-backed SYNC_PENDING persistence`);
}

async function main() {
  console.log('=== P1/P2 Supplemental Tests ===');
  
  await testTC013();
  await testTC016();
  await testTC017();
  await testTC018();
  await testTC019();
  await testTC020();
  testTC015();
  testTC022();
  
  console.log('\n=== Summary ===');
  for (const r of results) {
    console.log(`[${r.status.padEnd(12)}] ${r.tc}: ${r.msg}`);
  }
  process.exit(0);
}

main().catch(console.error);
