"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const supertest_1 = __importDefault(require("supertest"));
const bcrypt_1 = __importDefault(require("bcrypt"));
process.env.NODE_ENV = 'test';
vitest_1.vi.mock('../src/db', () => ({
    openReadonly: () => ({ close: () => { } }),
    openReadWrite: () => ({ close: () => { } }),
    getDb: () => ({ close: () => { } }),
}));
const app_1 = require("../src/app");
async function setup() {
    const hash = await bcrypt_1.default.hash('testpass', 10);
    process.env.APPROVAL_ADMIN_USER = 'admin';
    process.env.APPROVAL_ADMIN_PASS_HASH = hash;
}
(0, vitest_1.describe)('Rate limiting', () => {
    (0, vitest_1.beforeEach)(async () => {
        await setup();
        const { failedLogins } = await Promise.resolve().then(() => __importStar(require('../src/auth')));
        failedLogins.clear();
    });
    (0, vitest_1.it)('GET /health returns 200 without auth', async () => {
        const app = (0, app_1.createApp)();
        const res = await (0, supertest_1.default)(app).get('/health');
        (0, vitest_1.expect)(res.status).toBe(200);
        (0, vitest_1.expect)(res.body).toEqual({ status: 'ok' });
    });
    (0, vitest_1.it)('POST /login 5 failures with same IP+username locks account → 429', async () => {
        const { failedLogins } = await Promise.resolve().then(() => __importStar(require('../src/auth')));
        failedLogins.clear();
        const app = (0, app_1.createApp)();
        const agent = supertest_1.default.agent(app);
        // Simulate 5 failures manually with correct IP
        const { recordFailure, isLocked } = await Promise.resolve().then(() => __importStar(require('../src/auth')));
        // supertest uses 127.0.0.1
        const testIp = '::ffff:127.0.0.1';
        for (let i = 0; i < 5; i++) {
            recordFailure(testIp, 'admin');
        }
        // Now locked
        (0, vitest_1.expect)(isLocked(testIp, 'admin')).toBe(true);
        // Next login attempt should get 429
        const getRes = await agent.get('/login');
        const csrfMatch = getRes.text.match(/name="_csrf" value="([^"]+)"/);
        const csrfToken = csrfMatch?.[1] ?? '';
        const res = await agent
            .post('/login')
            .send(`username=admin&password=testpass&_csrf=${csrfToken}`)
            .set('Content-Type', 'application/x-www-form-urlencoded');
        (0, vitest_1.expect)(res.status).toBe(429);
    });
});
