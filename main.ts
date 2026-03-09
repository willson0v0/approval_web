import { createApp } from './src/app';

const PORT = parseInt(process.env.PORT ?? '3000', 10);
const HOST = process.env.HOST ?? '127.0.0.1';

const app = createApp();

app.listen(PORT, HOST, () => {
  console.log(`approval-web listening on http://${HOST}:${PORT}`);
});
