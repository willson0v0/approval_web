"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loginRouter = void 0;
const express_1 = require("express");
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const csrf_1 = require("../csrf");
const auth_1 = require("../auth");
exports.loginRouter = (0, express_1.Router)();
// Rate limit on all /login routes (GET + POST) to prevent CSRF token harvesting
const loginRateLimit = (0, express_rate_limit_1.default)({
    windowMs: 60 * 1000, // 1 minute
    max: 10, // 10 total requests per IP per minute (GET+POST combined)
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later.' },
});
// Stricter limit on POST only
const loginPostRateLimit = (0, express_rate_limit_1.default)({
    windowMs: 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts, please try again later.' },
});
// Only allow redirect to trusted domains (prevent open redirect)
const ALLOWED_NEXT_PATTERN = /^https?:\/\/(openclaw|approval)\.willson0v0\.com(\/.*)?$/;
function safeNext(raw) {
    if (typeof raw === 'string' && ALLOWED_NEXT_PATTERN.test(raw))
        return raw;
    return '/';
}
// Security response headers for all login responses
function setSecurityHeaders(res) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
}
function renderLoginPage(csrfToken, nextUrl, errorMsg, attemptsLeft) {
    const attemptsHint = attemptsLeft !== undefined && attemptsLeft > 0
        ? `<p class="hint">剩余尝试次数：${attemptsLeft}</p>`
        : '';
    return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>审批系统 - 登录</title>
  <style>
    body { font-family: sans-serif; max-width: 400px; margin: 80px auto; padding: 20px; }
    .error { color: red; margin-bottom: 10px; }
    .hint { color: #888; font-size: 0.9em; margin: 4px 0; }
    input { display: block; width: 100%; padding: 8px; margin: 8px 0; box-sizing: border-box; }
    button { padding: 10px 20px; background: #0070f3; color: white; border: none; cursor: pointer; border-radius: 4px; }
  </style>
</head>
<body>
  <h1>审批系统登录</h1>
  ${errorMsg ? `<p class="error">${errorMsg}</p>` : ''}
  ${attemptsHint}
  <form method="POST" action="/login${nextUrl !== '/approve' ? `?next=${encodeURIComponent(nextUrl)}` : ''}">
    <input type="hidden" name="_csrf" value="${csrfToken}">
    <label>用户名
      <input type="text" name="username" required autocomplete="username">
    </label>
    <label>密码
      <input type="password" name="password" required autocomplete="current-password">
    </label>
    <button type="submit">登录</button>
  </form>
</body>
</html>`;
}
exports.loginRouter.get('/login', loginRateLimit, csrf_1.csrfMiddleware, (req, res) => {
    setSecurityHeaders(res);
    const token = req.csrfToken();
    const next = safeNext(req.query.next);
    res.send(renderLoginPage(token, next));
});
exports.loginRouter.post('/login', loginRateLimit, loginPostRateLimit, csrf_1.csrfMiddleware, async (req, res) => {
    setSecurityHeaders(res);
    const ip = req.ip ?? 'unknown';
    const { username, password } = req.body;
    const csrfToken = req.csrfToken();
    const next = safeNext(req.query.next);
    if (!username || !password) {
        res.status(400).send(renderLoginPage(csrfToken, next, '请输入用户名和密码'));
        return;
    }
    // Sanitize: username must be a reasonable string
    if (typeof username !== 'string' || username.length > 128) {
        res.status(400).send(renderLoginPage(csrfToken, next, '输入无效'));
        return;
    }
    if ((0, auth_1.isLocked)(ip, username)) {
        res.status(429).send(renderLoginPage(csrfToken, next, '账户已被锁定，请 15 分钟后重试'));
        return;
    }
    const valid = await (0, auth_1.verifyCredentials)(username, password);
    if (!valid) {
        (0, auth_1.recordFailure)(ip, username);
        const left = (0, auth_1.remainingAttempts)(ip, username);
        const msg = left > 0
            ? `用户名或密码错误`
            : '账户已被锁定，请 15 分钟后重试';
        res.status(401).send(renderLoginPage(csrfToken, next, msg, left > 0 ? left : undefined));
        return;
    }
    (0, auth_1.clearFailures)(ip, username);
    req.session.authenticated = true;
    req.session.userId = username;
    req.session.role = valid; // 'admin' | 'viewer'
    res.redirect(302, next);
});
exports.loginRouter.post('/logout', (req, res) => {
    req.session.destroy(() => {
        res.redirect(302, '/login');
    });
});
