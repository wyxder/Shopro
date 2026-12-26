/**
 * rsi-agent Edge Function — 智能数据分析与 RSI 自进化统一编排入口
 * actions 覆盖：智能分析 / 决策建议 / 闭环总控 / L1 MAPL / L2 PLRM / L3 ARSE
 */
import { handleCorsPreflight, getCorsHeaders } from '../_shared/cors.ts';
import { authenticateRequest, createServiceClient } from '../_shared/auth.ts';
import { RsiError, logRsiError, recordRsiModelCall } from './shared.ts';
import {
  analyzeVideoData, getAnalysisReport, listSuggestions, submitSuggestionFeedback,
} from './analysis.ts';
import {
  approveWriteback, createCycle, createProposal, listCycles, rollbackWriteback,
  runAttribution, startShadowRegression,
} from './loop.ts';
import {
  approvePolicy, confirmPolicy, inferPolicies, listPolicies, rollbackPolicy,
  submitPolicyForApproval,
} from './policy.ts';
import {
  clearMyPreferences, getRewardModel, listAdapters, listEvidence, toggleAdapter,
} from './preference.ts';
import { distillSkills, listSkills, offlineSkill, rollbackSkill, verifySkill } from './skill.ts';

function ok(data: unknown, req: Request): Response {
  return new Response(JSON.stringify({ code: 0, message: 'success', data }), {
    status: 200,
    headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
  });
}

function err(message: string, code: number, status: number, req: Request): Response {
  return new Response(JSON.stringify({ code, message, data: null }), {
    status,
    headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
  });
}

/**
 * 变异类 action 白名单：示例数据来源（source='sample'）统一拒绝写回，
 * 命中即返回 SAMPLE_READONLY(4300)，且不写 audit_logs 与 model_calls。
 */
const MUTATION_ACTIONS: ReadonlySet<string> = new Set([
  'submit_suggestion_feedback',
  'create_cycle', 'run_attribution', 'create_proposal', 'start_shadow_regression',
  'approve_writeback', 'rollback_writeback',
  'infer_policies', 'confirm_policy', 'submit_policy_for_approval', 'approve_policy', 'rollback_policy',
  'toggle_adapter', 'clear_my_preferences',
  'distill_skills', 'verify_skill', 'offline_skill', 'rollback_skill',
]);

/** 提取纵向追踪标识（cycle_id/version 透传） */
function buildTraceMeta(body: Record<string, unknown>): Record<string, unknown> {
  const meta: Record<string, unknown> = {};
  if (body.cycleId) meta.cycle_id = String(body.cycleId);
  if (body.proposalId) meta.proposal_id = String(body.proposalId);
  if (body.jobId) meta.job_id = String(body.jobId);
  if (body.targetVersion !== undefined) meta.version = body.targetVersion;
  return meta;
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  const start = Date.now();
  const supabase = createServiceClient();
  let action = '';
  let userId: string | null = null;
  let traceMeta: Record<string, unknown> = {};

  try {
    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    action = String(body.action ?? '');
    traceMeta = buildTraceMeta(body);
    if (!action) return err('缺少 action 参数', 1001, 400, req);

    const auth = await authenticateRequest(req);
    if (!auth.userId || auth.isServiceRole) {
      return err('该能力需要登录授权，请携带有效的 Authorization 令牌', 4001, 401, req);
    }
    userId = auth.userId;
    const authHeader = req.headers.get('Authorization') ?? req.headers.get('authorization') ?? '';

    // 示例数据只读守卫：在分发前统一拦截，不产生任何写库与台账记录
    if (body.source === 'sample' && MUTATION_ACTIONS.has(action)) {
      return err('示例数据不可用于写回', 4300, 400, req);
    }

    let result: unknown;
    switch (action) {
      // ─── 智能分析与决策建议 ──────────────────────────────────────────
      case 'analyze_video_data':
        result = await analyzeVideoData(supabase, userId, body, authHeader); break;
      case 'get_analysis_report':
        result = await getAnalysisReport(supabase, userId, body); break;
      case 'list_suggestions':
        result = await listSuggestions(supabase, userId, body, authHeader); break;
      case 'submit_suggestion_feedback':
        result = await submitSuggestionFeedback(supabase, userId, body); break;

      // ─── RSI 闭环总控 ────────────────────────────────────────────────
      case 'list_cycles':
        result = await listCycles(supabase, userId); break;
      case 'create_cycle':
        result = await createCycle(supabase, userId, body); break;
      case 'run_attribution':
        result = await runAttribution(supabase, userId, body, authHeader); break;
      case 'create_proposal':
        result = await createProposal(supabase, userId, body); break;
      case 'start_shadow_regression':
        result = await startShadowRegression(supabase, userId, body); break;
      case 'approve_writeback':
        result = await approveWriteback(supabase, userId, body); break;
      case 'rollback_writeback':
        result = await rollbackWriteback(supabase, userId, body); break;

      // ─── L1 MAPL 用户级策略 ──────────────────────────────────────────
      case 'infer_policies':
        result = await inferPolicies(supabase, userId); break;
      case 'list_policies':
        result = await listPolicies(supabase, userId, body); break;
      case 'confirm_policy':
        result = await confirmPolicy(supabase, userId, body); break;
      case 'submit_policy_for_approval':
        result = await submitPolicyForApproval(supabase, userId, body); break;
      case 'approve_policy':
        result = await approvePolicy(supabase, userId, body); break;
      case 'rollback_policy':
        result = await rollbackPolicy(supabase, userId, body); break;

      // ─── L2 PLRM 偏好学习 ────────────────────────────────────────────
      case 'list_evidence':
        result = await listEvidence(supabase, userId, body); break;
      case 'get_reward_model':
        result = await getRewardModel(supabase, userId); break;
      case 'list_adapters':
        result = await listAdapters(supabase, userId); break;
      case 'toggle_adapter':
        result = await toggleAdapter(supabase, userId, body); break;
      case 'clear_my_preferences':
        result = await clearMyPreferences(supabase, userId); break;

      // ─── L3 ARSE 技能进化 ────────────────────────────────────────────
      case 'distill_skills':
        result = await distillSkills(supabase, userId, body, authHeader); break;
      case 'verify_skill':
        result = await verifySkill(supabase, userId, body); break;
      case 'list_skills':
        result = await listSkills(supabase, userId, body); break;
      case 'offline_skill':
        result = await offlineSkill(supabase, userId, body); break;
      case 'rollback_skill':
        result = await rollbackSkill(supabase, userId, body); break;

      default:
        return err(`未知操作: ${action}`, 1002, 400, req);
    }

    await recordRsiModelCall(supabase, {
      userId, action, status: 'success', latencyMs: Date.now() - start, meta: traceMeta,
    });
    return ok(result, req);
  } catch (e) {
    const msg = e instanceof Error ? e.message : '服务内部错误';
    const code = e instanceof RsiError ? e.code : 5000;
    const status = e instanceof RsiError ? e.status : 500;
    console.error(`[rsi-agent][${action}]`, msg);
    await logRsiError(supabase, action, msg, userId, traceMeta);
    await recordRsiModelCall(supabase, {
      userId, action, status: 'error', latencyMs: Date.now() - start, errorMsg: msg, meta: traceMeta,
    });
    return err(msg, code, status, req);
  }
});