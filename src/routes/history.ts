import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware';
import { openReadonly } from '../db';

export const historyRouter = Router();

interface Task {
  id: string;
  command: string;
  status: string;
  created_at: number;
  expires_at: number;
  submitted_by?: string;
  output?: string;
}

historyRouter.get('/history', requireAuth, (req: Request, res: Response) => {
  const { status, from, to, page } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page ?? '1', 10));
  const pageSize = 100;
  const offset = (pageNum - 1) * pageSize;

  let db;
  try {
    db = openReadonly();
    let query = 'SELECT * FROM tasks WHERE 1=1';
    const params: (string | number)[] = [];

    const VALID_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED', 'DONE', 'FAILED', 'TIMEOUT', 'EXPIRED']);
    if (status) {
      const s = status.toUpperCase();
      if (!VALID_STATUSES.has(s)) {
        res.status(400).json({ error: 'Invalid status value' });
        return;
      }
      query += ' AND status = ?';
      params.push(s);
    }
    if (from) {
      const fromMs = new Date(from).getTime();
      if (!isNaN(fromMs)) {
        query += ' AND created_at >= ?';
        params.push(fromMs);
      }
    }
    if (to) {
      const toMs = new Date(to).getTime();
      if (!isNaN(toMs)) {
        query += ' AND created_at <= ?';
        params.push(toMs);
      }
    }

    const countRow = db.prepare(`SELECT COUNT(*) as cnt FROM (${query})`).get(...params) as { cnt: number };
    const total = countRow.cnt;

    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(pageSize, offset);

    const tasks = db.prepare(query).all(...params) as Task[];

    res.json({
      tasks,
      pagination: {
        page: pageNum,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  } finally {
    // @ts-ignore
    if (db) db.close();
  }
});

historyRouter.get('/history/:taskId', requireAuth, (req: Request, res: Response) => {
  const { taskId } = req.params;
  let db;
  try {
    db = openReadonly();
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as Task | undefined;
    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    res.json(task);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  } finally {
    // @ts-ignore
    if (db) db.close();
  }
});
