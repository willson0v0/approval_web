"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.healthRouter = void 0;
const express_1 = require("express");
exports.healthRouter = (0, express_1.Router)();
exports.healthRouter.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
});
/**
 * /auth-check — used by nginx auth_request for openclaw.willson0v0.com
 * Returns 200 if session is authenticated, 401 otherwise.
 * nginx will redirect 401 to approval login page.
 */
exports.healthRouter.get('/auth-check', (req, res) => {
    if (req.session.authenticated) {
        res.status(200).end();
    }
    else {
        res.status(401).end();
    }
});
