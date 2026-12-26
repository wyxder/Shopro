/**
 * RSI 智能数据分析与自进化统一 API 客户端
 * 所有 action 统一经 supabase.functions.invoke('rsi-agent') 调用
 */
import { supabase } from '@/db/supabase';
import { handleApiRequest, type ApiResponse, type RequestOptions } from './client';
import type {
  AnalysisReport, AnalysisRequest, AnalyzeResult, CycleTrigger, DecisionSuggestion,
  EvidenceFilter, OptimizationProposal, PersonalizationAdapter, PolicyEdits, PolicyQuery,
  PreferenceEvidence, RewardModel, RsiCycle, ShadowRegression, Skill, SuggestionFeedback, UserPolicy,
} from '@/types/rsi';

interface RsiEnvelope<T> {
  code: number;
  message: string;
  data: T | null;
}

/**
 * 统一调用 rsi-agent 并归一化 { code, message, data } 信封
 */
async function invokeRsi<T>(
  action: string,
  payload: Record<string, unknown> = {},
  options?: RequestOptions,
): Promise<ApiResponse<T>> {
  return handleApiRequest(async () => {
    const { data, error } = await supabase.functions.invoke('rsi-agent', {
      body: { action, ...payload },
    });
    if (error) {
      return { data: null, error };
    }
    const envelope = data as RsiEnvelope<T> | null;
    if (!envelope || typeof envelope.code !== 'number') {
      return { data: null, error: new Error('rsi-agent 响应格式异常') };
    }
    if (envelope.code !== 0) {
      return { data: null, error: new Error(envelope.message || '操作失败') };
    }
    return { data: envelope.data, error: null };
  }, options);
}

// ─── 智能分析与决策建议 ─────────────────────────────────────────────────────
export function analyzeVideoData(req: AnalysisRequest): Promise<ApiResponse<AnalyzeResult>> {
  return invokeRsi<AnalyzeResult>('analyze_video_data', {
    platforms: req.platforms,
    dateFrom: req.dateFrom,
    dateTo: req.dateTo,
    projectId: req.projectId,
  }, { timeoutMs: 60000 });
}

export function getAnalysisReport(jobId: string): Promise<ApiResponse<AnalysisReport>> {
  return invokeRsi<AnalysisReport>('get_analysis_report', { jobId });
}

export function listSuggestions(jobId: string): Promise<ApiResponse<DecisionSuggestion[]>> {
  return invokeRsi<DecisionSuggestion[]>('list_suggestions', { jobId });
}

export function submitSuggestionFeedback(
  suggestionId: string,
  feedback: SuggestionFeedback,
  source?: 'real' | 'sample',
): Promise<ApiResponse<null>> {
  return invokeRsi<null>('submit_suggestion_feedback', {
    suggestionId,
    feedback,
    ...(source ? { source } : {}),
  });
}

// ─── RSI 闭环总控 ───────────────────────────────────────────────────────────
export function listCycles(): Promise<ApiResponse<RsiCycle[]>> {
  return invokeRsi<RsiCycle[]>('list_cycles');
}

export function rollbackSkill(skillId: string, version: number): Promise<ApiResponse<Skill>> {
  return invokeRsi<Skill>('rollback_skill', { skillId, version });
}

export function createCycle(input: {
  trigger: CycleTrigger;
  targetRef: string;
  note?: string;
}): Promise<ApiResponse<RsiCycle>> {
  return invokeRsi<RsiCycle>('create_cycle', { ...input });
}

export function runAttribution(cycleId: string): Promise<ApiResponse<RsiCycle>> {
  return invokeRsi<RsiCycle>('run_attribution', { cycleId }, { timeoutMs: 60000 });
}

export function createProposal(input: {
  cycleId: string;
  evalMetric: string;
  baselineRef: string;
  passThreshold: number;
  description?: string;
}): Promise<ApiResponse<OptimizationProposal>> {
  return invokeRsi('create_proposal', { ...input });
}

export function startShadowRegression(proposalId: string): Promise<ApiResponse<ShadowRegression>> {
  return invokeRsi<ShadowRegression>('start_shadow_regression', { proposalId }, { timeoutMs: 60000 });
}

export function approveWriteback(cycleId: string): Promise<ApiResponse<{ version: number }>> {
  return invokeRsi<{ version: number }>('approve_writeback', { cycleId });
}

export function rollbackWriteback(cycleId: string, targetVersion: number): Promise<ApiResponse<null>> {
  return invokeRsi<null>('rollback_writeback', { cycleId, targetVersion });
}

// ─── L1 MAPL 用户级策略 ─────────────────────────────────────────────────────
export function inferPolicies(): Promise<ApiResponse<UserPolicy[]>> {
  return invokeRsi<UserPolicy[]>('infer_policies', {}, { timeoutMs: 60000 });
}

export function listPolicies(query: PolicyQuery = {}): Promise<ApiResponse<UserPolicy[]>> {
  return invokeRsi<UserPolicy[]>('list_policies', { ...query });
}

export function confirmPolicy(id: string, edits?: PolicyEdits): Promise<ApiResponse<UserPolicy>> {
  return invokeRsi<UserPolicy>('confirm_policy', { id, edits });
}

export function submitPolicyForApproval(id: string): Promise<ApiResponse<UserPolicy>> {
  return invokeRsi<UserPolicy>('submit_policy_for_approval', { id });
}

export function approvePolicy(id: string): Promise<ApiResponse<UserPolicy>> {
  return invokeRsi<UserPolicy>('approve_policy', { id });
}

export function rollbackPolicy(id: string, version: number): Promise<ApiResponse<UserPolicy>> {
  return invokeRsi<UserPolicy>('rollback_policy', { id, version });
}

// ─── L2 PLRM 偏好学习 ───────────────────────────────────────────────────────
export function listEvidence(filter: EvidenceFilter = {}): Promise<ApiResponse<PreferenceEvidence[]>> {
  return invokeRsi<PreferenceEvidence[]>('list_evidence', { ...filter });
}

export function getRewardModel(): Promise<ApiResponse<RewardModel>> {
  return invokeRsi('get_reward_model');
}

export function toggleAdapter(adapterId: string, enabled: boolean): Promise<ApiResponse<PersonalizationAdapter>> {
  return invokeRsi<PersonalizationAdapter>('toggle_adapter', { adapterId, enabled });
}

export function listAdapters(): Promise<ApiResponse<PersonalizationAdapter[]>> {
  return invokeRsi<PersonalizationAdapter[]>('list_adapters');
}

export function clearMyPreferences(): Promise<ApiResponse<null>> {
  return invokeRsi<null>('clear_my_preferences');
}

// ─── L3 ARSE 技能进化 ───────────────────────────────────────────────────────
export function distillSkills(trajectoryIds: string[]): Promise<ApiResponse<Skill[]>> {
  return invokeRsi<Skill[]>('distill_skills', { trajectoryIds }, { timeoutMs: 60000 });
}

export function verifySkill(skillId: string): Promise<ApiResponse<Skill>> {
  return invokeRsi<Skill>('verify_skill', { skillId }, { timeoutMs: 60000 });
}

export function listSkills(query = ''): Promise<ApiResponse<Skill[]>> {
  return invokeRsi<Skill[]>('list_skills', { query });
}

export function offlineSkill(skillId: string): Promise<ApiResponse<Skill>> {
  return invokeRsi<Skill>('offline_skill', { skillId });
}