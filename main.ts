import http from 'http';
import { createApp } from './src/app';
import { runMigrations } from './src/db';
import { createAgentHub } from './src/ws/agent-hub';

const PORT = parseInt(process.env.PORT ?? '3000', 10);
const HOST = process.env.HOST ?? '127.0.0.1';

runMigrations();

const app = createApp();
const server = http.createServer(app);
createAgentHub(server);

server.listen(PORT, HOST, () => {
  console.log(`approval-web listening on http://${HOST}:${PORT}`);
});
