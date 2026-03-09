import express from 'express';
import { sessionMiddleware } from './session';
import { loginRouter } from './routes/login';
import { approveRouter } from './routes/approve';
import { historyRouter } from './routes/history';
import { healthRouter } from './routes/health';
import { indexRouter } from './routes/index';

export function createApp(): express.Application {
  const app = express();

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
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());

  // Session
  app.use(sessionMiddleware);

  // Routes
  app.use(healthRouter);
  app.use(loginRouter);
  app.use(indexRouter);   // handles GET / and GET /index
  app.use(approveRouter);
  app.use(historyRouter);

  // CSRF error handler
  app.use((err: Error & { code?: string }, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err.code === 'EBADCSRFTOKEN') {
      res.status(403).send('<h2>CSRF 验证失败</h2>');
      return;
    }
    next(err);
  });

  return app;
}
