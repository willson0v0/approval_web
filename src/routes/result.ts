import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware';
import { openReadonly } from '../db';
import * as fs from 'fs';
import * as zlib from 'zlib';
import { promisify } from 'util';

export const resultRouter = Router();

const gunzip = promisify(zlib.gunzip);

// UUID v4 format validation (standard 8-4-4-4-12)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TaskResult {
  task_id: string;
  command: string;
  description?: string;
  status: string;
  exit_code?: number;
  created_at: number;
  log_file?: string;
  stdout_snippet?: string;
  stderr_snippet?: string;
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

function renderErrorPage(message: string, task: TaskResult | null): string {
  return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>错误 - 任务结果</title>
  <style>
    body { font-family: sans-serif; max-width: 800px; margin: 40px auto; padding: 20px; }
    .error-box { background: #fff3cd; border-left: 4px solid #ffc107; padding: 15px 20px; border-radius: 4px; }
    a { color: #0070f3; }
    @media (prefers-color-scheme: dark) {
      body { background: #1a1a1a; color: #e0e0e0; }
      .error-box { background: #2a2a2a; border-left-color: #ffc107; color: #e0e0e0; }
      a { color: #6ab0f5; }
    }
  </style>
</head>
<body>
  <h1>任务结果</h1>
  <div class="error-box">⚠️ ${escapeHtml(message)}</div>
  <p><a href="/">← 返回任务列表</a></p>
</body>
</html>`;
}

function renderResultPage(task: TaskResult, logContent: string | null, logError: string | null): string {
  const createdAt = new Date(task.created_at).toLocaleString('zh-CN');

  let logSection: string;
  if (logContent !== null) {
    // Full log available
    logSection = `
      <h3>完整日志</h3>
      <pre style="background:#1e1e1e;color:#d4d4d4;padding:20px;border-radius:6px;overflow-x:auto;white-space:pre-wrap;word-break:break-all;font-size:0.85em;max-height:600px;overflow-y:auto">${escapeHtml(logContent)}</pre>
    `;
  } else {
    // Fallback to snippets
    const errorDisplay = logError
      ? `<div class="error-box" style="margin-bottom:15px">⚠️ ${escapeHtml(logError)}</div>`
      : '';

    const hasSnippet = task.stdout_snippet || task.stderr_snippet;
    const snippetSection = hasSnippet
      ? `
        <h3>降级显示：日志片段（非完整内容）</h3>
        ${task.stdout_snippet ? `<h4>stdout（片段）</h4><pre style="background:#1e1e1e;color:#d4d4d4;padding:15px;border-radius:6px;overflow-x:auto;white-space:pre-wrap;word-break:break-all;font-size:0.85em">${escapeHtml(task.stdout_snippet)}</pre>` : ''}
        ${task.stderr_snippet ? `<h4>stderr（片段）</h4><pre style="background:#2d1b1b;color:#ffcccc;padding:15px;border-radius:6px;overflow-x:auto;white-space:pre-wrap;word-break:break-all;font-size:0.85em">${escapeHtml(task.stderr_snippet)}</pre>` : ''}
      `
      : '<p style="color:#999;font-style:italic">暂无任何日志内容</p>';

    logSection = errorDisplay + snippetSection;
  }

  const isPending = task.status === 'PENDING' || task.status === 'APPROVED';
  const pendingNote = isPending
    ? `<div style="background:#fff8e1;border-left:4px solid #f0ad4e;padding:10px 15px;margin-bottom:15px;font-size:0.9em">⏳ 任务尚未执行完成，日志内容可能不完整。</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>任务结果 - ${escapeHtml(task.task_id.slice(0, 8))}…</title>
  <style>
    body { font-family: sans-serif; max-width: 1000px; margin: 40px auto; padding: 20px; }
    h1 { margin-bottom: 8px; }
    .meta-table { border-collapse: collapse; margin-bottom: 20px; }
    .meta-table td { padding: 6px 12px 6px 0; vertical-align: top; color: #555; font-size: 0.9em; }
    .meta-table td:first-child { color: #999; white-space: nowrap; padding-right: 20px; }
    .error-box { background: #fff3cd; border-left: 4px solid #ffc107; padding: 12px 16px; border-radius: 4px; }
    a { color: #0070f3; }
    h3 { margin-top: 0; color: #333; }
    h4 { color: #555; margin-bottom: 6px; }
    @media (prefers-color-scheme: dark) {
      body { background: #1a1a1a; color: #e0e0e0; }
      .meta-table td { color: #e0e0e0; }
      .meta-table td:first-child { color: #aaa; }
      .error-box { background: #2a2a2a; border-left-color: #ffc107; color: #e0e0e0; }
      a { color: #6ab0f5; }
      h3 { color: #e0e0e0; }
      h4 { color: #aaa; }
    }
  </style>
</head>
<body>
  <p><a href="/">← 返回任务列表</a></p>
  <h1>任务执行结果</h1>
  ${pendingNote}
  <table class="meta-table">
    <tr><td>任务 ID</td><td style="font-family:monospace;font-size:0.85em">${escapeHtml(task.task_id)}</td></tr>
    <tr><td>命令</td><td style="font-family:monospace;font-size:0.85em;word-break:break-all">${escapeHtml(task.command)}</td></tr>
    ${task.description ? `<tr><td>描述</td><td>${escapeHtml(task.description)}</td></tr>` : ''}
    <tr><td>状态</td><td>${statusBadge(task.status)}</td></tr>
    ${task.exit_code !== undefined && task.exit_code !== null ? `<tr><td>退出码</td><td style="font-family:monospace">${task.exit_code}</td></tr>` : ''}
    <tr><td>提交时间</td><td>${escapeHtml(createdAt)}</td></tr>
  </table>
  <hr style="margin:20px 0;border:none;border-top:1px solid #eee">
  ${logSection}
</body>
</html>`;
}

resultRouter.get('/result/:taskId', requireAuth, async (req: Request, res: Response) => {
  const taskId = req.params['taskId'] as string;

  // 1. UUID format validation
  if (!UUID_RE.test(taskId)) {
    return res.status(400).send(renderErrorPage('无效的任务 ID 格式', null));
  }

  let db: any;
  let task: TaskResult | undefined;
  try {
    db = openReadonly();
    task = db.prepare(
      `SELECT task_id, command, description, status, exit_code, created_at,
              log_file, stdout_snippet, stderr_snippet
       FROM tasks WHERE task_id = ?`
    ).get(taskId) as TaskResult | undefined;
  } catch (err) {
    console.error('[result] DB error:', err);
    return res.status(500).send(renderErrorPage('数据库查询失败，请稍后重试', null));
  } finally {
    if (db) db.close();
  }

  // 2. Task not found
  if (!task) {
    return res.status(404).send(renderErrorPage(`任务 ${taskId} 不存在`, null));
  }

  // 3. Try to read full log
  let logContent: string | null = null;
  let logError: string | null = null;

  if (task.log_file) {
    try {
      let exists = false;
      try {
        await fs.promises.access(task.log_file, fs.constants.R_OK);
        exists = true;
      } catch {
        exists = false;
      }

      if (!exists) {
        logError = `日志文件不存在或不可读：${task.log_file}`;
      } else {
        const compressed = await fs.promises.readFile(task.log_file);
        const decompressed = await gunzip(compressed);
        logContent = decompressed.toString('utf8');
      }
    } catch (err: any) {
      console.error('[result] log read/decompress error:', err);
      logError = `日志读取失败：${err?.message ?? '未知错误'}`;
    }
  } else {
    logError = '该任务没有关联的日志文件';
  }

  res.send(renderResultPage(task, logContent, logError));
});
