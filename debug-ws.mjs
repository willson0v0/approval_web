import WebSocket from 'ws';

const WS_URL = 'ws://localhost:3099/ws/agent';
const key_a = 'test-key-a';

console.log('Connecting with test-mc-a key...');
const ws = new WebSocket(WS_URL, { headers: { 'Authorization': `Bearer ${key_a}` } });

ws.on('open', () => console.log('WS opened'));
ws.on('message', (data) => { console.log('msg:', data.toString()); });
ws.on('error', (e) => console.log('error:', e.message));
ws.on('close', (code, reason) => console.log('close:', code, reason.toString()));

setTimeout(() => { ws.close(); process.exit(0); }, 5000);
