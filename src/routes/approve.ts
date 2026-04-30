import { Router, Request, Response } from 'express';
import { requireAuth, requireAdmin } from '../middleware';
import { csrfMiddleware } from '../csrf';
import { openReadWrite } from '../db';
import { agentRegistry } from '../ws/agent-registry';
import type { PendingResult } from '../ws/agent-registry';
import { getMachineColor } from '../colors';
import { WebSocket } from 'ws';
import crypto from 'crypto';

export const approveRouter = Router();

// Load HMAC key from env for TokenService
function getHmacKey(): Buffer {
  const hexKey = process.env.HMAC_KEY;
  if (hexKey) return Buffer.from(hexKey, 'hex');
  // For development/testing: use a default key (should be set in prod)
  return Buffer.alloc(32, 0);
}

interface Task {
  task_id: string;
  command: string;
  status: string;
  machine_label?: string;
  created_at: number;
  expires_at: number;
  submitted_by?: string;
  description?: string;
  risk_hint?: string;
  agent_session_id?: string;
}

function renderApprovePage(task: Task, csrfToken: string, isViewer = false): string {
  const now = Date.now();
  const remainingMs = Math.max(0, task.expires_at - now);
  const remainingSec = Math.floor(remainingMs / 1000);
  const createdAt = new Date(task.created_at).toLocaleString('zh-CN');

  return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>审批任务</title>
  <style>
    body { font-family: sans-serif; max-width: 700px; margin: 40px auto; padding: 20px; }
    .task-info { background: #f4f4f4; padding: 15px; border-radius: 6px; margin: 20px 0; }
    .command { font-family: monospace; background: #333; color: #0f0; padding: 10px; border-radius: 4px; word-break: break-all; }
    #countdown { font-size: 1.2em; color: #e00; font-weight: bold; }
    .buttons { display: flex; gap: 15px; margin-top: 20px; }
    button { padding: 12px 30px; font-size: 1em; border: none; border-radius: 4px; cursor: pointer; }
    .approve-btn { background: #28a745; color: white; }
    .reject-btn { background: #dc3545; color: white; }
    .expired { color: #999; }
    .risk-hint { background:#ffe0e0; border:1px solid #f00; color:#900; padding:10px; border-radius:4px; margin:10px 0; }
    @media (prefers-color-scheme: dark) {
      body { background: #1a1a1a; color: #e0e0e0; }
      .task-info { background: #2a2a2a; border: 1px solid #444; }
      a { color: #6ab0f5; }
      .risk-hint { background:#3a1a1a; border:1px solid #c05050; color:#f08080; }
    }
  </style>
</head>
<body>
  <h1>待审批任务</h1>
  <div class="task-info">
    <p><strong>任务 ID：</strong>${escapeHtml(task.task_id)}</p>
    <p><strong>提交时间：</strong>${createdAt}</p>
    <p><strong>提交者：</strong>${escapeHtml(task.submitted_by ?? 'unknown')}</p>
    <p><strong>状态：</strong>${escapeHtml(task.status)}</p>
    ${task.machine_label ? `<p><strong>来源机器：</strong><span style="background-color:${getMachineColor(task.machine_label)};color:white;padding:4px 12px;border-radius:6px;font-size:14px;display:inline-block">${escapeHtml(task.machine_label)}</span></p>` : ''}
    <p><strong>来源会话 ID：</strong>${escapeHtml(task.agent_session_id ?? '未知')}</p>
    <p><strong>到期倒计时：</strong><span id="countdown">${remainingSec}s</span></p>
    <p><strong>任务背景：</strong>${escapeHtml(task.description ?? '（未提供）')}</p>
    ${task.risk_hint ? `<div class="risk-hint"><strong>⚠️ 风险提示：</strong>${escapeHtml(task.risk_hint)}</div>` : ''}
    <p><strong>命令：</strong></p>
    <div class="command">${escapeHtml(task.command)}</div>
  </div>
  ${task.status === 'PENDING' ? `
  <form method="POST" action="/approve/confirm" id="approveForm">
    <input type="hidden" name="_csrf" value="${csrfToken}">
    <input type="hidden" name="task_id" value="${escapeHtml(task.task_id)}">
    <input type="hidden" name="action" id="actionInput" value="">
    <div class="buttons">
      <button type="button" class="approve-btn" onclick="submitAction('approve')" ${isViewer ? 'disabled title="只读账户，无法审批"' : ''}>✅ 通过</button>
      <button type="button" class="reject-btn" onclick="submitAction('reject')" ${isViewer ? 'disabled title="只读账户，无法审批"' : ''}>❌ 拒绝</button>
      ${isViewer ? '<p style="color:#999;font-size:0.9em">当前账户为只读模式，无法执行审批操作。</p>' : ''}
    </div>
  </form>` : `<p style="color:#888;font-style:italic;">此任务已处理（${escapeHtml(task.status)}），无法再次操作。</p>`}
  <br>
  <form method="POST" action="/logout">
    <input type="hidden" name="_csrf" value="${csrfToken}">
    <button type="submit" style="background:#aaa;color:white;padding:6px 15px;border:none;cursor:pointer;">退出登录</button>
  </form>
  <script>
    let remaining = ${remainingSec};
    const el = document.getElementById('countdown');
    const interval = setInterval(() => {
      remaining--;
      if (remaining <= 0) {
        clearInterval(interval);
        if (el) { el.textContent = '已过期'; el.className = 'expired'; }
        document.querySelectorAll('.approve-btn, .reject-btn').forEach(b => b.disabled = true);
      } else {
        if (el) el.textContent = remaining + 's';
      }
    }, 1000);

    function submitAction(action) {
      document.getElementById('actionInput').value = action;
      document.getElementById('approveForm').submit();
    }
  </script>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderResultPage(action: string, taskId: string): string {
  const actionText = action === 'approve' ? '已通过' : '已拒绝';
  const color = action === 'approve' ? '#28a745' : '#dc3545';
  return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <title>审批结果</title>
  <style>
    body { font-family: sans-serif; max-width: 500px; margin: 80px auto; text-align: center; }
    .back-btn { display: inline-block; margin-top: 20px; padding: 10px 24px; background: #0070f3; color: white; border-radius: 4px; text-decoration: none; font-size: 0.95em; }
    a { color: #0070f3; }
    @media (prefers-color-scheme: dark) {
      body { background: #1a1a1a; color: #e0e0e0; }
      a { color: #6ab0f5; }
      .back-btn { color: white; }
    }
  </style>
</head>
<body>
  <h1 style="color:${color}">任务${actionText}</h1>
  <p>任务 ID：${escapeHtml(taskId)}</p>
  <p><a href="/history">查看历史记录</a> &nbsp; <a href="/approve">返回审批页</a></p>
  <a href="/" class="back-btn">← 回到主页</a>
</body>
</html>`;
}

approveRouter.get('/approve', requireAuth, csrfMiddleware, (req: Request, res: Response) => {
  const { task_id, token, expires } = req.query as Record<string, string>;
  if (!task_id) {
    res.status(400).send('<h2>错误：缺少 task_id 参数</h2>');
    return;
  }

  // Fetch task from DB
  let db;
  try {
    db = openReadWrite();
    const task = db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(task_id) as Task | undefined;
    if (!task) {
      res.status(404).send('<h2>任务不存在</h2>');
      return;
    }
    const csrfToken = (req as Request & { csrfToken(): string }).csrfToken();
    const isViewer = req.session.role === 'viewer';
    res.send(renderApprovePage(task, csrfToken, isViewer));
  } catch (err) {
    // DB may not exist in dev, return placeholder
    const csrfToken = (req as Request & { csrfToken(): string }).csrfToken();
    const isViewer = req.session.role === 'viewer';
    const placeholderTask: Task = {
      task_id: task_id,
      command: '(DB 不可用，无法加载任务详情)',
      status: 'PENDING',
      created_at: Date.now(),
      expires_at: Date.now() + 600000,
      submitted_by: 'unknown',
    };
    res.send(renderApprovePage(placeholderTask, csrfToken, isViewer));
  } finally {
    // @ts-ignore
    if (db) db.close();
  }
});

approveRouter.post('/approve/confirm', requireAdmin, csrfMiddleware, async (req: Request, res: Response) => {
  const { task_id, action, token, expires } = req.body as Record<string, string>;

  if (!task_id || !action) {
    res.status(400).send('<h2>错误：缺少必要参数</h2>');
    return;
  }

  if (action !== 'approve' && action !== 'reject') {
    res.status(400).send('<h2>无效操作</h2>');
    return;
  }

  let db;
  try {
    db = openReadWrite();
    const task = db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(task_id) as Task | undefined;
    if (!task) {
      res.status(404).send('<h2>任务不存在</h2>');
      return;
    }

    // Verify token if provided
    if (token && expires) {
      const expiresSec = parseInt(expires, 10);
      const nowSec = Math.floor(Date.now() / 1000);
      if (expiresSec < nowSec) {
        res.status(400).send('<h2>令牌已过期</h2>');
        return;
      }

      const hmacKey = getHmacKey();
      const message = `${task_id}:${task.command}:${expiresSec}`;
      const expected = crypto.createHmac('sha256', hmacKey).update(message, 'utf8').digest('hex');
      try {
        const providedBuf = Buffer.from(token, 'hex');
        const expectedBuf = Buffer.from(expected, 'hex');
        if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
          res.status(403).send('<h2>令牌无效</h2>');
          return;
        }
      } catch {
        res.status(403).send('<h2>令牌格式错误</h2>');
        return;
      }
    }

    const newStatus = action === 'approve' ? 'APPROVED' : 'REJECTED';
    db.prepare('UPDATE tasks SET status = ? WHERE task_id = ?').run(newStatus, task_id);

    // Push approval result to connected agent via WebSocket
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

    // Fire-and-forget callback to root-daemon (C7)
    const callbackPort = process.env.INTERNAL_CALLBACK_PORT ?? '3001';
    const callbackUrl = `http://127.0.0.1:${callbackPort}/internal/callback`;
    fetch(callbackUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task_id, action }),
      signal: AbortSignal.timeout(3000),
    }).catch((err: Error) => {
      console.warn('[approval-web] callback to root-daemon failed:', err.message);
    });

    res.status(200).send(renderResultPage(action, task_id));
  } catch (err) {
    res.status(500).send(`<h2>内部错误</h2><pre>${String(err)}</pre>`);
  } finally {
    // @ts-ignore
    if (db) db.close();
  }
});
