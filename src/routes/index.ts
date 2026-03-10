import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware';
import { openReadonly } from '../db';
import { getMachineColor } from '../colors';

export const indexRouter = Router();

const PAGE_SIZE = 10;

interface TaskRow {
  task_id: string;
  command: string;
  description?: string;
  status: string;
  created_at: number;
  expires_at: number;
  stdout_snippet?: string;
  machine_label?: string;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function statusBadge(status: string): string {
  const map: Record<string, string> = {
    PENDING:  'background:#f0ad4e;color:#fff',
    APPROVED: 'background:#5cb85c;color:#fff',
    REJECTED: 'background:#d9534f;color:#fff',
    DONE:     'background:#5cb85c;color:#fff',
    FAILED:   'background:#d9534f;color:#fff',
    TIMEOUT:  'background:#777;color:#fff',
    EXPIRED:  'background:#aaa;color:#fff',
  };
  const style = map[status] ?? 'background:#ccc;color:#333';
  return `<span style="padding:2px 8px;border-radius:3px;font-size:0.85em;${style}">${escapeHtml(status)}</span>`;
}

function renderIndexPage(
  tasks: TaskRow[],
  page: number,
  total: number,
  isViewer: boolean,
): string {
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const rows = tasks.length === 0
    ? `<tr><td colspan="7" style="text-align:center;color:#999;padding:30px">暂无审批任务</td></tr>`
    : tasks.map(t => {
        const cmd = t.command.length > 100
          ? escapeHtml(t.command.slice(0, 100)) + '…'
          : escapeHtml(t.command);
        const machineLabel = t.machine_label ?? 'vps';
        const badgeColor = getMachineColor(machineLabel);
        const machineBadge = `<span class="machine-badge" style="background-color:${badgeColor};color:white;padding:2px 8px;border-radius:4px;font-size:12px;">${escapeHtml(machineLabel)}</span>`;
        const createdAt = new Date(t.created_at).toLocaleString('zh-CN');
        const expired = Date.now() > t.expires_at;
        const expiresAt = new Date(t.expires_at).toLocaleString('zh-CN');
        const expiresDisplay = expired
          ? `<span style="color:#d9534f">${expiresAt}（已过期）</span>`
          : `<span style="color:#555">${expiresAt}</span>`;

        let actionCell = '—';
        if (t.status === 'PENDING' && !expired && !isViewer) {
          actionCell = `<a href="/approve?task_id=${escapeHtml(t.task_id)}" style="color:#0070f3">审批</a>`;
        } else if (t.status === 'PENDING' && !expired && isViewer) {
          actionCell = `<a href="/approve?task_id=${escapeHtml(t.task_id)}" style="color:#999">查看</a>`;
        } else if (t.stdout_snippet !== undefined) {
          actionCell = `<a href="/result/${escapeHtml(t.task_id)}" style="color:#0070f3">查看结果</a>`;
        }

        return `<tr>
          <td style="max-width:200px;word-break:break-all;font-size:0.85em;color:#333">${cmd}</td>
          <td>${escapeHtml(t.description ?? '—')}</td>
          <td>${machineBadge}</td>
          <td style="white-space:nowrap">${createdAt}</td>
          <td style="white-space:nowrap">${expiresDisplay}</td>
          <td>${statusBadge(t.status)}</td>
          <td>${actionCell}</td>
        </tr>`;
      }).join('\n');

  const prevDisabled = page <= 1;
  const nextDisabled = page >= totalPages;

  return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>审批任务列表</title>
  <style>
    body { font-family: sans-serif; max-width: 1000px; margin: 40px auto; padding: 20px; }
    h1 { margin-bottom: 8px; }
    .subtitle { color: #888; margin-bottom: 20px; font-size: 0.9em; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #f4f4f4; text-align: left; padding: 10px; font-size: 0.9em; color: #555; }
    td { padding: 10px; border-bottom: 1px solid #eee; vertical-align: top; }
    tr:hover td { background: #fafafa; }
    .pagination { display: flex; justify-content: space-between; align-items: center; margin-top: 20px; }
    .pagination a { padding: 8px 18px; background: #0070f3; color: white; border-radius: 4px; text-decoration: none; }
    .pagination a.disabled { background: #ccc; pointer-events: none; }
    .pagination .info { color: #666; font-size: 0.9em; }
    .viewer-hint { background: #fff8e1; border-left: 4px solid #f0ad4e; padding: 10px 15px; margin-bottom: 15px; font-size: 0.9em; }
    .logout { float: right; font-size: 0.85em; color: #999; }
    @media (prefers-color-scheme: dark) {
      body { background: #1a1a1a; color: #e0e0e0; }
      th { background: #2a2a2a; color: #aaa; }
      td { border-bottom-color: #444; color: #e0e0e0; }
      tr:hover td { background: #2a2a2a; }
      .subtitle { color: #aaa; }
      .pagination a { color: white; }
      .pagination a.disabled { background: #444; color: #aaa; }
      .pagination .info { color: #aaa; }
      .viewer-hint { background: #2a2a2a; border-left-color: #f0ad4e; color: #e0e0e0; }
      a { color: #6ab0f5; }
    }
  </style>
</head>
<body>
  <div>
    <form method="POST" action="/logout" style="display:inline;float:right">
      <button style="background:none;border:none;color:#999;cursor:pointer;font-size:0.85em">退出登录</button>
    </form>
    <h1>审批任务列表</h1>
  </div>
  <p class="subtitle">共 ${total} 条任务，当前第 ${page} / ${totalPages} 页</p>
  ${isViewer ? '<div class="viewer-hint">当前账户为<strong>只读模式</strong>，可查看任务，无法执行审批操作。</div>' : ''}
  <table>
    <thead>
      <tr>
        <th>命令（前100字符）</th>
        <th>描述</th>
        <th>来源机器</th>
        <th>提交时间</th>
        <th>超时时间</th>
        <th>状态</th>
        <th>操作</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>
  <div class="pagination">
    <a href="/?page=${page - 1}" class="${prevDisabled ? 'disabled' : ''}">← 上一页</a>
    <span class="info">第 ${page} 页 / 共 ${totalPages} 页（${total} 条）</span>
    <a href="/?page=${page + 1}" class="${nextDisabled ? 'disabled' : ''}">下一页 →</a>
  </div>
</body>
</html>`;
}

// GET / — task index page
indexRouter.get('/', requireAuth, (req: Request, res: Response) => {
  const rawPage = parseInt((req.query.page as string) ?? '1', 10);
  const page = Number.isFinite(rawPage) ? Math.max(1, rawPage) : 1;
  const offset = (page - 1) * PAGE_SIZE;
  const isViewer = req.session.role === 'viewer';

  let db;
  try {
    db = openReadonly();
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM tasks').get() as { cnt: number };
    const total = countRow.cnt;
    const tasks = db
      .prepare('SELECT task_id, command, description, status, machine_label, created_at, expires_at, stdout_snippet FROM tasks ORDER BY created_at DESC LIMIT ? OFFSET ?')
      .all(PAGE_SIZE, offset) as TaskRow[];
    res.send(renderIndexPage(tasks, page, total, isViewer));
  } catch (err) {
    console.error('[index] DB error:', err);
    // DB not available (dev/test environment)
    res.send(renderIndexPage([], page, 0, isViewer));
  } finally {
    // @ts-ignore
    if (db) db.close();
  }
});

// GET /index (alias)
indexRouter.get('/index', requireAuth, (req: Request, res: Response) => {
  const qs = req.query.page ? `?page=${req.query.page}` : '';
  res.redirect(302, `/${qs}`);
});
