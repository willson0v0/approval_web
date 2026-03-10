import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { csrfMiddleware } from '../csrf';
import { verifyCredentials, isLocked, recordFailure, clearFailures, remainingAttempts } from '../auth';

export const loginRouter = Router();

// Rate limit on all /login routes (GET + POST) to prevent CSRF token harvesting
const loginRateLimit = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 10, // 10 total requests per IP per minute (GET+POST combined)
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// Stricter limit on POST only
const loginPostRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts, please try again later.' },
});

// Only allow redirect to trusted domains (prevent open redirect)
const ALLOWED_NEXT_PATTERN = /^https?:\/\/(openclaw|approval)\.willson0v0\.com(\/.*)?$/;

function safeNext(raw: unknown): string {
  if (typeof raw === 'string' && ALLOWED_NEXT_PATTERN.test(raw)) return raw;
  return '/';
}

// Security response headers for all login responses
function setSecurityHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
}

function renderLoginPage(csrfToken: string, nextUrl: string, errorMsg?: string, attemptsLeft?: number): string {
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
    @media (prefers-color-scheme: dark) {
      body { background: #1a1a1a; color: #e0e0e0; }
      .hint { color: #aaa; }
      input { background: #333; color: #e0e0e0; border: 1px solid #444; }
    }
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

loginRouter.get('/login', loginRateLimit, csrfMiddleware, (req: Request, res: Response) => {
  setSecurityHeaders(res);
  const token = (req as Request & { csrfToken(): string }).csrfToken();
  const next = safeNext(req.query.next);
  res.send(renderLoginPage(token, next));
});

loginRouter.post('/login', loginRateLimit, loginPostRateLimit, csrfMiddleware, async (req: Request, res: Response) => {
  setSecurityHeaders(res);
  const ip = req.ip ?? 'unknown';
  const { username, password } = req.body as { username?: string; password?: string };
  const csrfToken = (req as Request & { csrfToken(): string }).csrfToken();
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

  if (isLocked(ip, username)) {
    res.status(429).send(renderLoginPage(csrfToken, next, '账户已被锁定，请 15 分钟后重试'));
    return;
  }

  const valid = await verifyCredentials(username, password);
  if (!valid) {
    recordFailure(ip, username);
    const left = remainingAttempts(ip, username);
    const msg = left > 0
      ? `用户名或密码错误`
      : '账户已被锁定，请 15 分钟后重试';
    res.status(401).send(renderLoginPage(csrfToken, next, msg, left > 0 ? left : undefined));
    return;
  }

  clearFailures(ip, username);
  req.session.authenticated = true;
  req.session.userId = username;
  req.session.role = valid; // 'admin' | 'viewer'
  res.redirect(302, next);
});

loginRouter.post('/logout', (req: Request, res: Response) => {
  req.session.destroy(() => {
    res.redirect(302, '/login');
  });
});
