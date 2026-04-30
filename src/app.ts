import express from 'express';
import { sessionMiddleware } from './session';
import { loginRouter } from './routes/login';
import { approveRouter } from './routes/approve';
import { historyRouter } from './routes/history';
import { healthRouter } from './routes/health';
import { indexRouter } from './routes/index';
import { resultRouter } from './routes/result';
import { tasksRouter } from './routes/tasks';
import { openReadWrite } from './db';
import { agentRegistry } from './ws/agent-registry';
import type { PendingResult } from './ws/agent-registry';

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
  app.use(resultRouter);
  app.use('/api/tasks', tasksRouter);

  // Test-only route: bypass CSRF and session auth for integration tests
  if (process.env.NODE_ENV === 'test') {
    app.post('/test/approve', express.json(), async (req, res) => {
      const { taskId, action } = req.body as { taskId: number; action: 'approve' | 'reject' };
      if (!taskId || !action) {
        res.status(400).json({ error: 'missing taskId or action' });
        return;
      }
      if (action !== 'approve' && action !== 'reject') {
        res.status(400).json({ error: 'invalid action' });
        return;
      }

      let db;
      try {
        db = openReadWrite();
        const task = db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(String(taskId)) as {
          task_id: string; command: string; status: string; machine_label?: string;
          created_at: number; expires_at: number; submitted_by?: string;
          description?: string;
        } | undefined;
        if (!task) {
          res.status(404).json({ error: 'task not found' });
          return;
        }

        const newStatus = action === 'approve' ? 'APPROVED' : 'REJECTED';
        db.prepare('UPDATE tasks SET status = ? WHERE task_id = ?').run(newStatus, String(taskId));

        const machineLabel = task.machine_label;
        if (machineLabel) {
          const result: PendingResult = {
            taskId: Number(task.task_id),
            action: action as 'approve' | 'reject',
            timestamp: Date.now(),
            retryCount: 0,
            command: task.command,
            description: task.description,
          };
          if (agentRegistry.isConnected(machineLabel)) {
            agentRegistry.getSession(machineLabel)!.ws.send(JSON.stringify({
              type: 'APPROVAL_RESULT',
              taskId: result.taskId,
              action: result.action,
              timestamp: result.timestamp,
              command: task.command,
              description: task.description,
            }));
          } else {
            agentRegistry.bufferResult(machineLabel, result);
          }
        }

        res.json({ ok: true, taskId });
      } catch (err) {
        res.status(500).json({ error: String(err) });
      } finally {
        // @ts-ignore
        if (db) db.close();
      }
    });
  }

  // CSRF error handler
  app.use((err: Error & { code?: string }, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err.code === 'EBADCSRFTOKEN') {
      res.status(403).send('<h2>CSRF 验证失败</h2>');
      return;
    }
    next(err);
  });

  // Global error handler
  app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const isDev = process.env.NODE_ENV !== 'production';
    console.error(err);
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: isDev ? err.message : 'Internal server error',
      },
    });
  });

  return app;
}
