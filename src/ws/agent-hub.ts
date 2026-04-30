import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage } from 'http';
import type { Server } from 'http';
import { authenticateAgentRequest } from '../auth';
import { agentRegistry } from './agent-registry';
import { openReadWrite } from '../db';

const PING_INTERVAL_MS = 30_000;
const PONG_TIMEOUT_MS = 10_000;

interface WsMessage {
  type: string;
  [key: string]: unknown;
}

function sendJson(ws: WebSocket, obj: unknown): void {
  try {
    if ((ws.readyState as number) === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  } catch (err) {
    console.error('[agent-hub] sendJson error:', err);
  }
}

export function createAgentHub(httpServer: Server): WebSocketServer {
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws/agent',
    verifyClient: (info, cb) => {
      const authHeader = info.req.headers['authorization'] as string | undefined;
      const machineLabel = authenticateAgentRequest(authHeader);
      if (!machineLabel) {
        cb(false, 401, 'Unauthorized');
        return;
      }
      cb(true);
    },
  });

  // Heartbeat interval
  const heartbeatInterval = setInterval(() => {
    for (const session of agentRegistry.getAllSessions()) {
      if (!session.isAlive) {
        console.log(`[agent-hub] Heartbeat timeout for ${session.machineLabel}, closing`);
        session.ws.terminate();
        agentRegistry.unregister(session.machineLabel);
        continue;
      }
      session.isAlive = false;
      session.lastPingAt = Date.now();
      sendJson(session.ws, { type: 'PING', timestamp: Date.now() });

      // Schedule pong timeout check
      const label = session.machineLabel;
      setTimeout(() => {
        const s = agentRegistry.getSession(label);
        if (s && !s.isAlive) {
          console.log(`[agent-hub] PONG timeout for ${label}, closing`);
          s.ws.terminate();
          agentRegistry.unregister(label);
        }
      }, PONG_TIMEOUT_MS);
    }
  }, PING_INTERVAL_MS);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    // Authenticate
    const machineLabel = authenticateAgentRequest(req.headers['authorization']);
    if (!machineLabel) {
      console.warn('[agent-hub] Auth failed, closing connection');
      ws.close(1008, 'Unauthorized');
      return;
    }

    console.log(`[agent-hub] Connected: ${machineLabel}`);
    const session = agentRegistry.register(machineLabel, ws);
    session.isAlive = true;

    // Send CONNECTED ack
    sendJson(ws, {
      type: 'CONNECTED',
      machineLabel,
      timestamp: Date.now(),
    });

    // Flush any pending results from before reconnect
    agentRegistry.flushPendingResults(machineLabel);

    ws.on('message', (data: Buffer | string) => {
      let msg: WsMessage;
      try {
        msg = JSON.parse(data.toString()) as WsMessage;
      } catch {
        sendJson(ws, { type: 'ERROR', code: 'PARSE_ERROR', message: 'Invalid JSON' });
        return;
      }

      try {
        handleMessage(ws, machineLabel, msg);
      } catch (err) {
        console.error(`[agent-hub] Error handling message from ${machineLabel}:`, err);
        sendJson(ws, { type: 'ERROR', code: 'INTERNAL_ERROR', message: 'Internal error' });
      }
    });

    ws.on('close', () => {
      console.log(`[agent-hub] Disconnected: ${machineLabel}`);
      // Only unregister if this ws is still the current session's ws
      // (prevents late close events from a replaced connection from unregistering the new session)
      const currentSession = agentRegistry.getSession(machineLabel);
      if (currentSession && currentSession.ws === ws) {
        agentRegistry.unregister(machineLabel);
      }
    });

    ws.on('error', (err) => {
      console.error(`[agent-hub] WS error for ${machineLabel}:`, err);
    });
  });

  return wss;
}

function handleMessage(ws: WebSocket, machineLabel: string, msg: WsMessage): void {
  switch (msg.type) {
    case 'PONG': {
      const session = agentRegistry.getSession(machineLabel);
      if (session) session.isAlive = true;
      break;
    }

    case 'SUBMIT_TASK': {
      handleSubmitTask(ws, machineLabel, msg);
      break;
    }

    case 'RESULT_ACK': {
      handleResultAck(machineLabel, msg);
      break;
    }

    case 'SYNC_PENDING': {
      handleSyncPending(ws, machineLabel);
      break;
    }

    default:
      sendJson(ws, {
        type: 'ERROR',
        code: 'UNKNOWN_TYPE',
        message: `Unknown message type: ${msg.type}`,
      });
  }
}

function handleSubmitTask(ws: WebSocket, machineLabel: string, msg: WsMessage): void {
  const requestId = msg['requestId'] as string | undefined;
  const task = msg['task'] as {
    command?: string;
    description?: string;
    requestedBy?: string;
    metadata?: unknown;
  } | undefined;

  if (!requestId || !task?.command) {
    sendJson(ws, {
      type: 'ERROR',
      code: 'INVALID_MESSAGE',
      message: 'Missing requestId or task.command',
    });
    return;
  }

  // Validate UUID v4 format
  const uuidV4Re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuidV4Re.test(requestId)) {
    sendJson(ws, {
      type: 'ERROR',
      code: 'INVALID_REQUEST_ID',
      message: 'requestId must be UUID v4',
    });
    return;
  }

  let db;
  try {
    db = openReadWrite();
    // Check for existing task with same requestId (idempotent)
    const existing = db
      .prepare('SELECT task_id FROM tasks WHERE request_id = ?')
      .get(requestId) as { task_id: number } | undefined;

    if (existing) {
      sendJson(ws, {
        type: 'TASK_ACK',
        requestId,
        taskId: Number(existing.task_id),
      });
      return;
    }

    const now = Date.now();
    const expiresAt = now + 10 * 60 * 1000; // 10 minutes default

    // Insert new task - columns must match what approval-web expects
    const insertResult = db.prepare(`
      INSERT INTO tasks (command, description, status, machine_label, request_id,
                         created_at, expires_at, agent_session_id, submitted_at, timeout_sec)
      VALUES (?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, 300)
    `).run(
      task.command,
      task.description ?? '',
      machineLabel,
      requestId,
      now,
      expiresAt,
      machineLabel,
      now,
    );

    const taskId = Number(insertResult.lastInsertRowid);

    // task_id column is TEXT primary key - must be set explicitly after insert
    // Use the rowid (as string) to fill the task_id column
    db.prepare('UPDATE tasks SET task_id = ? WHERE rowid = ?').run(String(taskId), taskId);

    sendJson(ws, {
      type: 'TASK_ACK',
      requestId,
      taskId,
    });

    console.log(`[agent-hub] Task submitted: ${taskId} from ${machineLabel}`);
  } catch (err) {
    console.error('[agent-hub] handleSubmitTask error:', err);
    sendJson(ws, { type: 'ERROR', code: 'INTERNAL_ERROR', message: String(err) });
  } finally {
    if (db) db.close();
  }
}

function handleResultAck(machineLabel: string, msg: WsMessage): void {
  const taskId = msg['taskId'];
  if (taskId === undefined) return;

  let db;
  try {
    db = openReadWrite();
    db.prepare('UPDATE tasks SET executed_at = ? WHERE task_id = ?').run(Date.now(), String(taskId));
    agentRegistry.removeFlushedTaskId(machineLabel, Number(taskId));
    console.log(`[agent-hub] RESULT_ACK for task ${taskId} from ${machineLabel}`);
  } catch (err) {
    console.error('[agent-hub] handleResultAck error:', err);
  } finally {
    if (db) db.close();
  }
}

function handleSyncPending(ws: WebSocket, machineLabel: string): void {
  let db;
  try {
    db = openReadWrite();
    // Exclude tasks already flushed but not yet ACK'd (flushedTaskIds set)
    const flushedIds = agentRegistry.getFlushedTaskIds(machineLabel);

    const rows = db
      .prepare(`
        SELECT task_id, status, command, description FROM tasks
        WHERE machine_label = ?
          AND status IN ('APPROVED', 'REJECTED')
          AND executed_at IS NULL
      `)
      .all(machineLabel) as Array<{ task_id: number; status: string; command: string; description?: string }>;

    // Filter out tasks already flushed but not yet ACK'd
    const toSend = rows.filter(r => !flushedIds.has(Number(r.task_id)));

    console.log(`[agent-hub] SYNC_PENDING for ${machineLabel}: ${rows.length} tasks (${toSend.length} after dedup)`);

    for (const row of toSend) {
      sendJson(ws, {
        type: 'APPROVAL_RESULT',
        taskId: Number(row.task_id),
        action: row.status === 'APPROVED' ? 'approve' : 'reject',
        timestamp: Date.now(),
        command: row.command,
        description: row.description,
      });
    }
  } catch (err) {
    console.error('[agent-hub] handleSyncPending error:', err);
    sendJson(ws, { type: 'ERROR', code: 'INTERNAL_ERROR', message: String(err) });
  } finally {
    if (db) db.close();
  }
}
