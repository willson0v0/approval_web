/**
 * Minimal IPC message types for approval-web → root-daemon communication.
 */

export interface SubmitTaskPayload {
  command: string;
  description: string;
  riskHint?: string;
  agentSessionId: string;
  timeoutSec?: number;
  expiresInSec?: number;
  /** Task ID pre-assigned by approval-web before IPC submission */
  preAssignedTaskId: string;
}

export interface TaskAcceptedPayload {
  taskId: string;
  approvalLink: string;
  expiresAt: number; // Unix ms
}

export interface ErrorPayload {
  code: string;
  message: string;
  taskId?: string | null;
}

export type IpcMessage =
  | {
      $schema: 'ipc/v1/submit_task';
      type: 'SUBMIT_TASK';
      payload: SubmitTaskPayload;
    }
  | {
      $schema: 'ipc/v1/task_accepted';
      type: 'TASK_ACCEPTED';
      payload: TaskAcceptedPayload;
    }
  | {
      $schema: 'ipc/v1/error';
      type: 'ERROR';
      payload: ErrorPayload;
    };

export function createSubmitTaskMessage(payload: SubmitTaskPayload): IpcMessage {
  return {
    $schema: 'ipc/v1/submit_task',
    type: 'SUBMIT_TASK',
    payload,
  };
}
