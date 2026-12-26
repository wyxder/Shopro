/**
 * rsi-agent 纯逻辑层（零运行时依赖，可被 Node 测试直接导入）
 * 覆盖：四阶段/五态状态机、提案三必填校验、异常阈值判定、反馈极性转换、写回幂等
 */

export const CYCLE_STAGE_ORDER = ['attribution', 'proposal', 'regression', 'writeback'] as const;

/** RSI 闭环状态机允许的迁移（不可跳步） */
export const CYCLE_ALLOWED_TRANSITIONS: Record<string, string[]> = {
  pending_attribution: ['attributed', 'manual'],
  attributed: ['proposal_ready', 'blocked'],
  proposal_ready: ['regressing', 'blocked'],
  regressing: ['awaiting_approval', 'regression_failed'],
  awaiting_approval: ['written_back', 'archived'],
  written_back: ['rolled_back'],
  rolled_back: [],
  blocked: [],
  manual: [],
  archived: [],
  regression_failed: [],
  regression_passed: ['awaiting_approval'],
};

export function canTransitionCycle(from: string, to: string): boolean {
  return (CYCLE_ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}

/** L1 用户级策略五态状态机允许的迁移 */
export const POLICY_ALLOWED_TRANSITIONS: Record<string, string[]> = {
  candidate: ['confirmed'],
  confirmed: ['pending_approval'],
  pending_approval: ['active', 'rolled_back'],
  active: ['pending_approval', 'rolled_back'],
  rolled_back: [],
};

export function canTransitionPolicy(from: string, to: string): boolean {
  return (POLICY_ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}

export interface ProposalInput {
  evalMetric?: string;
  baselineRef?: string;
  passThreshold?: number | string | null;
}

/** 优化提案三必填校验：eval_metric / baseline_ref / pass_threshold */
export function validateProposalInput(input: ProposalInput): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!input.evalMetric || !String(input.evalMetric).trim()) missing.push('eval_metric');
  if (!input.baselineRef || !String(input.baselineRef).trim()) missing.push('baseline_ref');
  if (input.passThreshold === undefined || input.passThreshold === null || input.passThreshold === '') {
    missing.push('pass_threshold');
  } else if (!Number.isFinite(Number(input.passThreshold))) {
    missing.push('pass_threshold');
  }
  return { ok: missing.length === 0, missing };
}

/** 环比异常判定：默认阈值 ±20% */
export function detectAnomalyChange(
  baseline: number,
  current: number,
  thresholdPct = 20,
): { changePct: number; anomalous: boolean } {
  if (!Number.isFinite(baseline) || baseline === 0 || !Number.isFinite(current)) {
    return { changePct: 0, anomalous: false };
  }
  const changePct = Math.round(((current - baseline) / baseline) * 10000) / 100;
  return { changePct, anomalous: Math.abs(changePct) >= thresholdPct };
}

export type FeedbackInput = 'adopted' | 'ignored' | 'invalid' | 'none';

/** 行为 → 偏好证据极性转换 */
export function feedbackToEvidence(
  feedback: FeedbackInput,
): { kind: 'adopt' | 'abandon'; polarity: 'positive' | 'negative' } | null {
  switch (feedback) {
    case 'adopted':
      return { kind: 'adopt', polarity: 'positive' };
    case 'ignored':
    case 'invalid':
      return { kind: 'abandon', polarity: 'negative' };
    default:
      return null;
  }
}

/** 写回前置条件：影子回归结论 passed 且闭环处于待审批 */
export function canWriteback(cycleStatus: string, regressionConclusion: string): boolean {
  return regressionConclusion === 'passed' && cycleStatus === 'awaiting_approval';
}

/** 写回幂等：已写回状态重复提交不重复生效 */
export function isWritebackIdempotent(cycleStatus: string): boolean {
  return cycleStatus === 'written_back';
}

/** 技能三态状态机 */
export const SKILL_ALLOWED_TRANSITIONS: Record<string, string[]> = {
  pending_verified: ['verified', 'offline'],
  verified: ['offline'],
  offline: ['verified'],
};

export function canTransitionSkill(from: string, to: string): boolean {
  return (SKILL_ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}