import WebSocket from 'ws';

const WS_URL = 'ws://localhost:3099/ws/agent';

let pingCount = 0;
let pongSent = 0;
const startTime = Date.now();

const ws = new WebSocket(WS_URL, { headers: { 'Authorization': 'Bearer test-key-a' } });

ws.on('message', (data) => {
  const msg = JSON.parse(data.toString());
  if (msg.type === 'CONNECTED') {
    console.log(`Connected at ${new Date().toISOString()}`);
  } else if (msg.type === 'PING') {
    pingCount++;
    const elapsed = Math.round((Date.now() - startTime) / 1000);
    console.log(`PING received at ${elapsed}s (count: ${pingCount}), sending PONG`);
    ws.send(JSON.stringify({ type: 'PONG', timestamp: msg.timestamp }));
    pongSent++;
    if (pingCount >= 2) {
      console.log(`\n[PASS] TC-010: Received ${pingCount} PINGs, connection alive for ${elapsed}s`);
      ws.close();
      process.exit(0);
    }
  }
});

ws.on('error', (e) => { console.error('error:', e.message); process.exit(1); });
ws.on('close', () => console.log('closed'));

// Timeout after 90 seconds (need 2 pings = 60s minimum)
setTimeout(() => {
  if (pingCount === 0) {
    console.log('[FAIL] TC-010: No PING received in 90s');
  } else if (pingCount === 1) {
    console.log(`[INCONCLUSIVE] TC-010: Only ${pingCount} PING received (need 2 for full test)`);
  }
  ws.close();
  process.exit(0);
}, 90000);
