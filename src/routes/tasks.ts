/**
 * POST /api/tasks/submit — Submit a new task for approval (C3)
 *
 * Middleware chain:
 *   1. express-rate-limit (per-IP 30 req/min)
 *   2. novaAuthMiddleware (Bearer token against NOVA_API_KEY)
 *
 * Request body validation:
 *   - machineLabel: required, whitelist ['vps', 'willson-wsl']
 *   - command:      required, string, max 4096
 *   - description:  required, string, max 1024
 *   - riskHint:     optional, string
 *   - timeoutSec:   optional, number
 *   - agentSessionId: optional, string
 *
 * Response:
 *   - 200 { taskId, approvalLink } on success
 *   - 400 { error: { code, message } } on validation failure
 *   - 401 { error: { code, message } } on auth failure
 *   - 500 { error: { code, message } } on internal error
 */

import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import net from 'node:net';
import { novaAuthMiddleware } from '../auth';
import { openReadWrite } from '../db';
import { encodeMessage } from '../ipc/framing';
import { createSubmitTaskMessage } from '../ipc/types';
import type { SubmitTaskPayload } from '../ipc/types';

export const tasksRouter = Router();

// ── Constants ──────────────────────────────────────────────────────────────────

const ALLOWED_MACHINE_LABELS = ['vps', 'willson-wsl'] as const;
const APPROVAL_BASE_URL = 'https://approval.willson0v0.com/approve';
const DEFAULT_EXPIRES_IN_SEC = 86400; // 24 hours
const DEFAULT_TIMEOUT_SEC = 300; // 5 minutes
const IPC_SOCKET_PATH = process.env.IPC_SOCKET_PATH ?? '/var/run/root-daemon.sock';
const IPC_TIMEOUT_MS = 5000;

// ── Rate limiter ───────────────────────────────────────────────────────────────

const submitLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please try again later.',
    },
  },
});

// ── Helpers ────────────────────────────────────────────────────────────────────

function getHmacKey(): Buffer {
  const hexKey = process.env.HMAC_KEY;
  if (hexKey) return Buffer.from(hexKey, 'hex');
  // Development fallback
  return Buffer.alloc(32, 0);
}

function generateApprovalLink(taskId: string, command: string, expiresAt: number): string {
  const hmacKey = getHmacKey();
  const expiresSec = Math.floor(expiresAt / 1000);
  const message = `${taskId}:${command}:${expiresSec}`;
  const token = crypto.createHmac('sha256', hmacKey).update(message, 'utf8').digest('hex');
  return (
    `${APPROVAL_BASE_URL}?task_id=${encodeURIComponent(taskId)}` +
    `&token=${token}` +
    `&expires=${expiresSec}`
  );
}

/**
 * Send a SUBMIT_TASK IPC message to the root-daemon via Unix socket.
 * Fire-and-forget style; logs on error but does not block the response.
 */
function sendIpcSubmitTask(payload: SubmitTaskPayload): void {
  const message = createSubmitTaskMessage(payload);
  const framed = encodeMessage(message);

  const socket = net.createConnection(IPC_SOCKET_PATH);

  const timer = setTimeout(() => {
    socket.destroy(new Error('IPC connect timeout'));
  }, IPC_TIMEOUT_MS);

  socket.on('connect', () => {
    clearTimeout(timer);
    socket.write(framed);
    socket.end();
  });

  socket.on('error', (err) => {
    clearTimeout(timer);
    console.error('[tasks] IPC send error:', err.message);
  });
}

// ── Validation ─────────────────────────────────────────────────────────────────

interface SubmitBody {
  machineLabel?: unknown;
  command?: unknown;
  description?: unknown;
  riskHint?: unknown;
  timeoutSec?: unknown;
  agentSessionId?: unknown;
}

interface ValidationError {
  code: string;
  message: string;
}

function validateSubmitBody(body: SubmitBody): ValidationError | null {
  // machineLabel — required, whitelist
  if (body.machineLabel === undefined || body.machineLabel === null) {
    return { code: 'INVALID_BODY', message: 'machineLabel is required' };
  }
  if (typeof body.machineLabel !== 'string') {
    return { code: 'INVALID_BODY', message: 'machineLabel must be a string' };
  }
  if (!(ALLOWED_MACHINE_LABELS as readonly string[]).includes(body.machineLabel)) {
    return {
      code: 'INVALID_BODY',
      message: `machineLabel must be one of: ${ALLOWED_MACHINE_LABELS.join(', ')}`,
    };
  }

  // command — required, string, max 4096
  if (body.command === undefined || body.command === null) {
    return { code: 'INVALID_BODY', message: 'command is required' };
  }
  if (typeof body.command !== 'string') {
    return { code: 'INVALID_BODY', message: 'command must be a string' };
  }
  if (body.command.length > 4096) {
    return { code: 'INVALID_BODY', message: 'command must not exceed 4096 characters' };
  }

  // description — required, string, max 1024
  if (body.description === undefined || body.description === null) {
    return { code: 'INVALID_BODY', message: 'description is required' };
  }
  if (typeof body.description !== 'string') {
    return { code: 'INVALID_BODY', message: 'description must be a string' };
  }
  if (body.description.length > 1024) {
    return { code: 'INVALID_BODY', message: 'description must not exceed 1024 characters' };
  }

  // riskHint — optional, string
  if (body.riskHint !== undefined && body.riskHint !== null) {
    if (typeof body.riskHint !== 'string') {
      return { code: 'INVALID_BODY', message: 'riskHint must be a string' };
    }
  }

  // timeoutSec — optional, number
  if (body.timeoutSec !== undefined && body.timeoutSec !== null) {
    if (typeof body.timeoutSec !== 'number') {
      return { code: 'INVALID_BODY', message: 'timeoutSec must be a number' };
    }
  }

  // agentSessionId — optional, string
  if (body.agentSessionId !== undefined && body.agentSessionId !== null) {
    if (typeof body.agentSessionId !== 'string') {
      return { code: 'INVALID_BODY', message: 'agentSessionId must be a string' };
    }
  }

  return null;
}

// ── Route ──────────────────────────────────────────────────────────────────────

tasksRouter.post(
  '/submit',
  submitLimiter,
  novaAuthMiddleware,
  (req: Request, res: Response) => {
    const body = req.body as SubmitBody;

    // Validate request body
    const validationError = validateSubmitBody(body);
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    // All validated fields are definitely strings now
    const machineLabel = body.machineLabel as string;
    const command = body.command as string;
    const description = body.description as string;
    const riskHint = body.riskHint as string | undefined;
    const timeoutSec = body.timeoutSec as number | undefined;
    const agentSessionId = body.agentSessionId as string | undefined;

    // Prepare DB values
    const taskId = crypto.randomUUID();
    const now = Date.now();
    const expiresInSec = DEFAULT_EXPIRES_IN_SEC;
    const expiresAt = now + expiresInSec * 1000;
    const taskTimeoutSec = timeoutSec ?? DEFAULT_TIMEOUT_SEC;

    // Generate approval link
    const approvalLink = generateApprovalLink(taskId, command, expiresAt);

    let db;
    try {
      db = openReadWrite();

      db.prepare(
        `INSERT INTO tasks (
          task_id, command, description, status, machine_label,
          created_at, expires_at, timeout_sec,
          agent_session_id, risk_hint,
          submitted_at, submitted_by
        ) VALUES (
          @taskId, @command, @description, @status, @machineLabel,
          @createdAt, @expiresAt, @timeoutSec,
          @agentSessionId, @riskHint,
          @submittedAt, @submittedBy
        )`,
      ).run({
        taskId,
        command,
        description,
        status: 'PENDING',
        machineLabel,
        createdAt: now,
        expiresAt,
        timeoutSec: taskTimeoutSec,
        agentSessionId: agentSessionId ?? null,
        riskHint: riskHint ?? null,
        submittedAt: now,
        submittedBy: 'api',
      });
    } catch (err) {
      console.error('[tasks] DB insert failed:', err);
      res.status(500).json({
        error: { code: 'INTERNAL_ERROR', message: 'Failed to create task in database' },
      });
      return;
    } finally {
      // @ts-ignore
      if (db) db.close();
    }

    // Route by machineLabel
    if (machineLabel === 'vps') {
      // Fire-and-forget IPC to root-daemon
      const ipcPayload: SubmitTaskPayload = {
        command,
        description,
        riskHint: riskHint ?? undefined,
        agentSessionId: agentSessionId ?? 'unknown',
        timeoutSec: taskTimeoutSec,
        expiresInSec,
        preAssignedTaskId: taskId,
      };

      // Don't block the response — fire and forget
      setImmediate(() => {
        sendIpcSubmitTask(ipcPayload);
      });
    }
    // else (willson-wsl): no IPC needed; the WS agent handles it

    res.status(200).json({ taskId, approvalLink });
  },
);
