"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const app_1 = require("./src/app");
const PORT = parseInt(process.env.PORT ?? '3000', 10);
const HOST = process.env.HOST ?? '127.0.0.1';
const app = (0, app_1.createApp)();
app.listen(PORT, HOST, () => {
    console.log(`approval-web listening on http://${HOST}:${PORT}`);
});
