import type WebSocket from 'ws';

export interface PendingResult {
  taskId: number;
  action: 'approve' | 'reject';
  timestamp: number;
  retryCount: number;
  command?: string;
  description?: string;
}

export interface AgentSession {
  machineLabel: string;
  ws: WebSocket;
  connectedAt: number;
  lastPingAt: number;
  isAlive: boolean;
  pendingResults: PendingResult[];
  flushedTaskIds: Set<number>; // tasks pushed via flush but not yet RESULT_ACK'd
}

export class AgentRegistry {
  private sessions: Map<string, AgentSession> = new Map();
  private ghostBuffer: Map<string, PendingResult[]> = new Map();

  register(machineLabel: string, ws: WebSocket): AgentSession {
    const session: AgentSession = {
      machineLabel,
      ws,
      connectedAt: Date.now(),
      lastPingAt: Date.now(),
      isAlive: true,
      pendingResults: [],
      flushedTaskIds: new Set(),
    };
    this.sessions.set(machineLabel, session);

    // Migrate ghost buffer
    const ghost = this.ghostBuffer.get(machineLabel);
    if (ghost && ghost.length > 0) {
      session.pendingResults.push(...ghost);
      this.ghostBuffer.delete(machineLabel);
      console.log(`[agent-registry] Migrated ${ghost.length} buffered results for ${machineLabel}`);
    }

    return session;
  }

  unregister(machineLabel: string): void {
    const session = this.sessions.get(machineLabel);
    if (session) session.flushedTaskIds.clear();
    this.sessions.delete(machineLabel);
  }

  getFlushedTaskIds(machineLabel: string): Set<number> {
    const session = this.sessions.get(machineLabel);
    if (!session) return new Set();
    return new Set(session.flushedTaskIds); // 返回副本
  }

  removeFlushedTaskId(machineLabel: string, taskId: number): void {
    const session = this.sessions.get(machineLabel);
    if (session) session.flushedTaskIds.delete(taskId);
  }

  getSession(machineLabel: string): AgentSession | undefined {
    return this.sessions.get(machineLabel);
  }

  isConnected(machineLabel: string): boolean {
    const session = this.sessions.get(machineLabel);
    if (!session) return false;
    const { readyState } = session.ws as { readyState: number };
    return readyState === 1; // WebSocket.OPEN = 1
  }

  bufferResult(machineLabel: string, result: PendingResult): void {
    const session = this.sessions.get(machineLabel);
    if (!session) {
      // Buffer for future reconnect
      if (!this.ghostBuffer.has(machineLabel)) {
        this.ghostBuffer.set(machineLabel, []);
      }
      this.ghostBuffer.get(machineLabel)!.push(result);
      console.log(`[agent-registry] No session for ${machineLabel}, buffered for reconnect`);
      return;
    }
    session.pendingResults.push(result);
  }

  /**
   * Flush pending results to the connected client.
   * Sends each one and waits for RESULT_ACK before sending the next.
   * For simplicity, fires all at once (server handles idempotency via executedTaskIds on client).
   */
  flushPendingResults(machineLabel: string): void {
    const session = this.sessions.get(machineLabel);
    if (!session || !this.isConnected(machineLabel)) return;
    const pending = [...session.pendingResults];
    session.pendingResults = [];
    for (const result of pending) {
      try {
        session.ws.send(JSON.stringify({
          type: 'APPROVAL_RESULT',
          taskId: result.taskId,
          action: result.action,
          timestamp: result.timestamp,
          command: result.command,
          description: result.description,
        }));
        session.flushedTaskIds.add(result.taskId);
      } catch (err) {
        console.error(`[agent-registry] Failed to flush result to ${machineLabel}:`, err);
        session.pendingResults.push(result); // re-queue on error
      }
    }
  }

  getAllSessions(): AgentSession[] {
    return Array.from(this.sessions.values());
  }
}

// Singleton registry
export const agentRegistry = new AgentRegistry();
