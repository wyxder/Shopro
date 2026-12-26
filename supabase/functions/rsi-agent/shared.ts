/**
 * rsi-agent 共享工具：配置、统一错误、LLM 网关调用、审计与台账
 */
import { createClient } from 'npm:@supabase/supabase-js@2';

export type SupabaseClient = ReturnType<typeof createClient>;

/** 可调阈值集中配置（环境变量优先，默认值贴合 spec 4.x） */
export const CONFIG = {
  ANOMALY_THRESHOLD_PCT: Number(Deno.env.get('RSI_ANOMALY_THRESHOLD_PCT') ?? 20),
  MIN_SAMPLE_DAYS: Number(Deno.env.get('RSI_MIN_SAMPLE_DAYS') ?? 3),
  RETRIEVAL_TOPK: Number(Deno.env.get('RSI_RETRIEVAL_TOPK') ?? 20),
  REGRESSION_PASS_MIN: Number(Deno.env.get('RSI_REGRESSION_PASS_MIN') ?? 0.02),
  LLM_TIMEOUT_MS: Number(Deno.env.get('RSI_LLM_TIMEOUT_MS') ?? 6000),
  REWARD_MIN_EVIDENCE: Number(Deno.env.get('RSI_REWARD_MIN_EVIDENCE') ?? 10),
  EVALUATOR_MODE: Deno.env.get('RSI_EVALUATOR_MODE') ?? 'replay',
};

export const ERROR_CODES = {
  AUTH_REQUIRED: 4001,
  INVALID_RANGE: 4002,
  DATA_QUALITY: 4003,
  INVALID_STATE: 4100,
  PROPOSAL_INCOMPLETE: 4101,
  REGRESSION_NOT_PASSED: 4102,
  WRITEBACK_CONFLICT: 4103,
  ROLLBACK_FAILED: 4104,
  PREREQUISITE_NOT_MET: 4105,
  POLICY_ISOLATION: 4201,
  ANALYSIS_TIMEOUT: 5001,
} as const;

export class RsiError extends Error {
  code: number;
  status: number;

  constructor(message: string, code: number, status = 400) {
    super(message);
    this.name = 'RsiError';
    this.code = code;
    this.status = status;
  }
}

export interface LlmMeta {
  cycleId?: string;
  version?: number;
  [key: string]: unknown;
}

/**
 * 调用 ai-assistant 统一网关的 rsi_llm action（限流/审核/台账统一收敛）
 * 超时或失败返回 null，由调用方走本地降级路径
 */
export async function callGatewayLLM(
  prompt: string,
  systemPrompt: string | undefined,
  authHeader: string,
  meta: LlmMeta = {},
): Promise<string | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  if (!supabaseUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG.LLM_TIMEOUT_MS);
  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/ai-assistant`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': authHeader,
      },
      body: JSON.stringify({ action: 'rsi_llm', prompt, systemPrompt, meta }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (json?.code !== 0) return null;
    return typeof json?.data?.content === 'string' ? json.data.content : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 从 LLM 文本中提取 JSON（对象或数组），解析失败返回 null */
export function extractJson<T>(text: string | null): T | null {
  if (!text) return null;
  const objectMatch = text.match(/\{[\s\S]*\}/);
  const arrayMatch = text.match(/\[[\s\S]*\]/);
  const raw = objectMatch && arrayMatch
    ? (objectMatch.index! <= arrayMatch.index! ? objectMatch[0] : arrayMatch[0])
    : (objectMatch?.[0] ?? arrayMatch?.[0]);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** 写入 audit_logs（关键变更全程留痕） */
export async function writeAudit(
  supabase: SupabaseClient,
  userId: string,
  action: string,
  tableName: string,
  recordId: string | null,
  oldData: Record<string, unknown> | null,
  newData: Record<string, unknown> | null,
  reason?: string,
): Promise<void> {
  try {
    await supabase.from('audit_logs').insert({
      user_id: userId,
      action,
      table_name: tableName,
      record_id: recordId,
      old_data: oldData,
      new_data: newData ? { ...newData, reason: reason ?? null } : { reason: reason ?? null },
    });
  } catch {
    /* 审计写入失败不阻断主流程 */
  }
}

/** 写入 error_logs（关键链路异常留痕，含 cycle_id/version 透传） */
export async function logRsiError(
  supabase: SupabaseClient,
  action: string,
  message: string,
  userId: string | null,
  meta: Record<string, unknown> = {},
): Promise<void> {
  try {
    await supabase.from('error_logs').insert({
      user_id: userId,
      source: 'rsi-agent',
      action,
      error_msg: message,
      meta,
    });
  } catch {
    /* 日志写入失败不阻断主流程 */
  }
}

/** 写入 model_calls 台账（按 cycle_id/version 维度追踪） */
export async function recordRsiModelCall(
  supabase: SupabaseClient,
  params: {
    userId: string | null;
    action: string;
    status: string;
    latencyMs: number;
    errorMsg?: string;
    meta?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await supabase.from('model_calls').insert({
      user_id: params.userId,
      action: params.action,
      provider: 'rsi-agent',
      model: null,
      status: params.status,
      latency_ms: params.latencyMs,
      credits_cost: 0,
      error_msg: params.errorMsg ?? null,
      meta: params.meta ?? {},
    });
  } catch {
    /* 台账写入失败不阻断主流程 */
  }
}

/** 数值安全转换 */
export function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 保留两位小数 */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;