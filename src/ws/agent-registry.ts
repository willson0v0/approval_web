import type WebSocket from 'ws';

export interface PendingResult {
  taskId: number;
  action: 'approve' | 'reject';
  timestamp: number;
  retryCount: number;
}

export interface AgentSession {
  machineLabel: string;
  ws: WebSocket;
  connectedAt: number;
  lastPingAt: number;
  isAlive: boolean;
  pendingResults: PendingResult[];
}

export class AgentRegistry {
  private sessions: Map<string, AgentSession> = new Map();

  register(machineLabel: string, ws: WebSocket): AgentSession {
    const session: AgentSession = {
      machineLabel,
      ws,
      connectedAt: Date.now(),
      lastPingAt: Date.now(),
      isAlive: true,
      pendingResults: [],
    };
    this.sessions.set(machineLabel, session);
    return session;
  }

  unregister(machineLabel: string): void {
    this.sessions.delete(machineLabel);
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
    let session = this.sessions.get(machineLabel);
    if (!session) {
      // Create a ghost entry with no ws (will be populated on reconnect)
      // We can't create a real session without ws, so just log
      console.warn(`[agent-registry] No session for ${machineLabel}, buffering discarded`);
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
        }));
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
