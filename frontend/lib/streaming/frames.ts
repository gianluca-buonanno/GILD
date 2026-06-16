// Mirror of backend gild/streaming/schema.py — keep in sync (one taxonomy, both sides).

export type TokenFrame = { type: "token"; content: string };
export type ToolCallFrame = {
  type: "tool_call";
  id: string;
  name: string;
  args: Record<string, unknown>;
};
export type ToolResultFrame = {
  type: "tool_result";
  id: string;
  result: unknown;
  error: string | null;
};
export type UsageFrame = {
  type: "usage";
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_duration_ms: number | null;
};
export type ProgressFrame = {
  type: "progress";
  status: string;
  completed: number | null;
  total: number | null;
  percent: number | null;
};
export type ApprovalRequestFrame = {
  type: "approval_request";
  call_id: string;
  name: string;
  args: Record<string, unknown>;
};
export type ErrorFrame = { type: "error"; message: string; code: string | null };
export type DoneFrame = {
  type: "done";
  session_id: string | null;
  message_id: string | null;
  model: string | null;
};

export type Frame =
  | TokenFrame
  | ToolCallFrame
  | ToolResultFrame
  | UsageFrame
  | ProgressFrame
  | ApprovalRequestFrame
  | ErrorFrame
  | DoneFrame;
