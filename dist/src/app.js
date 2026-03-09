"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApp = createApp;
const express_1 = __importDefault(require("express"));
const session_1 = require("./session");
const login_1 = require("./routes/login");
const approve_1 = require("./routes/approve");
const history_1 = require("./routes/history");
const health_1 = require("./routes/health");
const index_1 = require("./routes/index");
function createApp() {
    const app = (0, express_1.default)();
    app.set('trust proxy', '127.0.0.1');
    // Global security headers
    app.use((_req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
        next();
    });
    // Body parsing
    app.use(express_1.default.urlencoded({ extended: true }));
    app.use(express_1.default.json());
    // Session
    app.use(session_1.sessionMiddleware);
    // Routes
    app.use(health_1.healthRouter);
    app.use(login_1.loginRouter);
    app.use(index_1.indexRouter); // handles GET / and GET /index
    app.use(approve_1.approveRouter);
    app.use(history_1.historyRouter);
    // CSRF error handler
    app.use((err, req, res, next) => {
        if (err.code === 'EBADCSRFTOKEN') {
            res.status(403).send('<h2>CSRF 验证失败</h2>');
            return;
        }
        next(err);
    });
    return app;
}
