// Mirror of backend gild/streaming/schema.py — keep in sync (one taxonomy, both sides).
// `agent` marks frames that belong to a SUBAGENT stream (the delegate call id); null/absent = main.

export type TokenFrame = { type: "token"; content: string; agent?: string | null };
export type ToolCallFrame = {
  type: "tool_call";
  id: string;
  name: string;
  args: Record<string, unknown>;
  agent?: string | null;
};
export type ToolResultFrame = {
  type: "tool_result";
  id: string;
  result: unknown;
  error: string | null;
  agent?: string | null;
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
  agent?: string | null;
};
export type VitalsFrame = {
  type: "vitals";
  step: number;
  max_steps: number;
  ctx_tokens: number | null;
  ctx_budget: number | null;
  model: string | null;
};
export type ApprovalRequestFrame = {
  type: "approval_request";
  call_id: string;
  name: string;
  args: Record<string, unknown>;
  summary?: string | null;
  risk?: string | null;
  agent?: string | null;
};
export type AnswerSource = {
  n: number;
  title: string;
  source_id?: string;
  chunk_id?: string;
};
export type SourcesFrame = { type: "sources"; sources: AnswerSource[]; agent?: string | null };
export type ErrorFrame = { type: "error"; message: string; code: string | null; agent?: string | null };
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
  | VitalsFrame
  | ApprovalRequestFrame
  | SourcesFrame
  | ErrorFrame
  | DoneFrame;
