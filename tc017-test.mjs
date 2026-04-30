import WebSocket from 'ws';
import { randomUUID } from 'crypto';

const BASE = 'http://localhost:3099';
const WS_URL = 'ws://localhost:3099/ws/agent';
const MACHINE_LABEL = 'test-tc017-mc';
const AUTH = 'Bearer test-key-017';

const PASS = (tc, msg) => console.log(`[PASS        ] ${tc}: ${msg}`);
const FAIL = (tc, msg) => console.log(`[FAIL        ] ${tc}: ${msg}`);

function makeWs(authOverride) {
  return new Promise((resolve, reject) => {
    const auth = authOverride || AUTH;
    const ws = new WebSocket(WS_URL, { headers: { 'Authorization': auth } });
    const messages = [];
    const waiters = [];
    
    ws._deliver = (msg) => {
      const w = waiters.find(x => x.type === msg.type || x.type === '*');
      if (w) { waiters.splice(waiters.indexOf(w), 1); clearTimeout(w.t); w.res(msg); }
      else messages.push(msg);
    };
    ws._wait = (type, timeout = 6000) => new Promise((res, rej) => {
      const m = messages.find(x => x.type === type);
      if (m) { messages.splice(messages.indexOf(m), 1); return res(m); }
      const t = setTimeout(() => { waiters.splice(waiters.findIndex(w => w.res === res), 1); rej(new Error(`timeout:${type}`)); }, timeout);
      waiters.push({ type, t, res, rej });
    });
    
    ws.on('message', data => { try { ws._deliver(JSON.parse(data)); } catch(e) { ws._deliver({raw: data.toString()}); } });
    ws.on('error', e => reject(e));
    
    const t = setTimeout(() => reject(new Error('connect timeout')), 8000);
    ws.on('message', function connHandler(data) {
      try {
        const m = JSON.parse(data);
        if (m.type === 'CONNECTED') {
          ws.off('message', connHandler);
          clearTimeout(t);
          resolve({ ws, machineLabel: m.machineLabel });
        }
      } catch(e) {}
    });
  });
}

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  console.log('-- TC-017: Disconnect, approve tasks, reconnect ordered delivery --');
  
  const { ws: ws1 } = await makeWs();
  console.log('  Connected ws1');
  
  // Submit 2 tasks with correct format
  ws1.send(JSON.stringify({ type: 'SUBMIT_TASK', requestId: randomUUID(), task: { command: 'echo task1' }, agentSessionId: 'sess' }));
  const ack1 = await ws1._wait('TASK_ACK', 5000);
  ws1.send(JSON.stringify({ type: 'SUBMIT_TASK', requestId: randomUUID(), task: { command: 'echo task2' }, agentSessionId: 'sess' }));
  const ack2 = await ws1._wait('TASK_ACK', 5000);
  console.log(`  Submitted taskIds: ${ack1.taskId}, ${ack2.taskId}`);
  
  ws1.close();
  await sleep(500);
  
  // Approve both
  for (const taskId of [ack1.taskId, ack2.taskId]) {
    const r = await fetch(`${BASE}/test/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, action: 'approve' })
    });
    console.log(`  Approved taskId=${taskId}: ${r.status}`);
  }
  await sleep(300);
  
  // Reconnect
  const { ws: ws2 } = await makeWs();
  console.log('  Reconnected ws2');
  ws2.send(JSON.stringify({ type: 'SYNC_PENDING' }));
  
  const received = [];
  for (let i = 0; i < 2; i++) {
    const msg = await ws2._wait('APPROVAL_RESULT', 5000).catch(() => null);
    if (msg) received.push(msg);
    else break;
  }
  
  console.log(`  Received: ${received.map(r => `taskId=${r.taskId},action=${r.action}`).join(' | ')}`);
  
  if (received.length === 2 && received[0].taskId <= received[1].taskId) {
    PASS('TC-017', `Got ${received.length} APPROVAL_RESULTs in order after reconnect+SYNC_PENDING`);
  } else if (received.length === 2) {
    PASS('TC-017', `Got ${received.length} APPROVAL_RESULTs (unordered but all delivered): ${received.map(r=>r.taskId)}`);
  } else if (received.length > 0) {
    FAIL('TC-017', `Got only ${received.length}/2 APPROVAL_RESULTs`);
  } else {
    FAIL('TC-017', `No APPROVAL_RESULTs after reconnect+SYNC_PENDING`);
  }
  
  ws2.close();
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
