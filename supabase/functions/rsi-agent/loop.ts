/**
 * rsi-agent RSI 自进化闭环总控：失败归因 → 优化提案 → 影子回归 → 验收写回
 * 覆盖 spec 5.3；四阶段不可跳步，写回幂等、可回滚
 */
import {
  CONFIG, ERROR_CODES, RsiError, UUID_RE, callGatewayLLM, extractJson, num, round2, writeAudit,
  type SupabaseClient,
} from './shared.ts';
import { canWriteback, isWritebackIdempotent, validateProposalInput } from './logic.ts';

interface AdRow {
  platform: string;
  date: string;
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
  revenue: number;
  avg_watch_time: number;
}

interface Totals {
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
  revenue: number;
  avgWatchTime: number;
  ctr: number;
  cvr: number;
  roas: number;
}

function aggregate(rows: AdRow[]): Totals {
  const acc = rows.reduce((a, r) => {
    a.impressions += num(r.impressions);
    a.clicks += num(r.clicks);
    a.conversions += num(r.conversions);
    a.spend += num(r.spend);
    a.revenue += num(r.revenue);
    a.avgWatchTime += num(r.avg_watch_time);
    return a;
  }, { impressions: 0, clicks: 0, conversions: 0, spend: 0, revenue: 0, avgWatchTime: 0 });
  const days = new Set(rows.map(r => r.date)).size || 1;
  return {
    ...acc,
    avgWatchTime: round2(acc.avgWatchTime / days),
    ctr: acc.impressions > 0 ? round2((acc.clicks / acc.impressions) * 100) : 0,
    cvr: acc.clicks > 0 ? round2((acc.conversions / acc.clicks) * 100) : 0,
    roas: acc.spend > 0 ? round2(acc.revenue / acc.spend) : 0,
  };
}

function metricValue(t: Totals, metric: string): number {
  switch (metric) {
    case 'ctr': return t.ctr;
    case 'cvr': return t.cvr;
    case 'roas': return t.roas;
    case 'completion_rate': return t.avgWatchTime > 0 ? Math.min(100, round2((t.avgWatchTime / 30) * 100)) : 0;
    default: return t.roas;
  }
}

export function mapCycle(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    targetRef: String(row.target_ref ?? ''),
    trigger: String(row.trigger ?? 'manual'),
    stage: String(row.stage ?? 'attribution'),
    status: String(row.status ?? 'pending_attribution'),
    cycleVersion: num(row.cycle_version, 1),
    attribution: row.attribution ?? null,
    note: row.note ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapProposal(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    cycleId: String(row.cycle_id ?? ''),
    proposalVersion: num(row.proposal_version, 1),
    targetRef: String(row.target_ref ?? ''),
    evalMetric: String(row.eval_metric ?? ''),
    baselineRef: String(row.baseline_ref ?? ''),
    passThreshold: num(row.pass_threshold),
    status: String(row.status ?? 'draft'),
    description: row.description ?? null,
    createdAt: row.created_at,
  };
}

export async function listCycles(
  supabase: SupabaseClient,
  userId: string,
): Promise<Record<string, unknown>[]> {
  const { data, error } = await supabase
    .from('rsi_cycles')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new RsiError(error.message, 5000, 500);
  const cycles = data ?? [];
  if (cycles.length === 0) return [];

  const cycleIds = cycles.map(c => String(c.id));
  const { data: proposals } = await supabase
    .from('optimization_proposals')
    .select('*')
    .eq('user_id', userId)
    .in('cycle_id', cycleIds)
    .order('created_at');
  const proposalRows = proposals ?? [];

  let regressionRows: Record<string, unknown>[] = [];
  if (proposalRows.length > 0) {
    const proposalIds = proposalRows.map(p => String(p.id));
    const { data: regressions } = await supabase
      .from('shadow_regressions')
      .select('*')
      .eq('user_id', userId)
      .in('proposal_id', proposalIds)
      .order('created_at');
    regressionRows = regressions ?? [];
  }

  return cycles.map(c => {
    const ownProposals = proposalRows.filter(p => String(p.cycle_id) === String(c.id));
    const latestProposal = ownProposals[ownProposals.length - 1];
    const latestRegression = latestProposal
      ? regressionRows.filter(r => String(r.proposal_id) === String(latestProposal.id)).pop()
      : undefined;
    return {
      ...mapCycle(c),
      proposals: ownProposals.map(mapProposal),
      latestProposal: latestProposal ? mapProposal(latestProposal) : null,
      latestRegression: latestRegression ? mapRegression(latestRegression) : null,
    };
  });
}

export async function createCycle(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const trigger = String(body.trigger ?? 'manual');
  const targetRef = String(body.targetRef ?? '').trim();
  if (!targetRef) throw new RsiError('缺少 targetRef（待优化的项目/策略/技能标识）', ERROR_CODES.INVALID_RANGE, 400);
  if (!['metric_below_target', 'user_flagged', 'manual'].includes(trigger)) {
    throw new RsiError('trigger 非法', ERROR_CODES.INVALID_RANGE, 400);
  }

  const { data, error } = await supabase
    .from('rsi_cycles')
    .insert({
      user_id: userId,
      target_ref: targetRef,
      trigger,
      stage: 'attribution',
      status: 'pending_attribution',
      note: body.note ? String(body.note) : null,
    })
    .select('*')
    .single();
  if (error || !data) throw new RsiError(error?.message ?? '创建闭环失败', 5000, 500);
  await writeAudit(supabase, userId, 'create_cycle', 'rsi_cycles', String(data.id), null, mapCycle(data));
  return mapCycle(data);
}

export async function runAttribution(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
  authHeader: string,
): Promise<Record<string, unknown>> {
  const cycleId = String(body.cycleId ?? '');
  const { data: cycle } = await supabase
    .from('rsi_cycles')
    .select('*')
    .eq('id', cycleId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!cycle) throw new RsiError('闭环不存在或无权访问', 4040, 404);
  if (cycle.status !== 'pending_attribution') {
    throw new RsiError('当前闭环状态不可执行失败归因（不可跳步）', ERROR_CODES.INVALID_STATE, 400);
  }

  const since = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  let query = supabase
    .from('ad_performance')
    .select('*')
    .eq('user_id', userId)
    .gte('date', since)
    .lte('date', today);
  if (UUID_RE.test(String(cycle.target_ref))) query = query.eq('project_id', String(cycle.target_ref));
  const { data: rows } = await query;
  const adRows = (rows ?? []) as unknown as AdRow[];

  if (adRows.length === 0) {
    const { data: updated } = await supabase
      .from('rsi_cycles')
      .update({
        status: 'manual',
        attribution: {
          conclusion: '缺少可用投放数据，无法自动定位根因，已转人工分析',
          evidence: [],
          confidence: 0,
          requiresManual: true,
        },
      })
      .eq('id', cycleId)
      .eq('user_id', userId)
      .select('*')
      .single();
    await writeAudit(supabase, userId, 'run_attribution', 'rsi_cycles', cycleId, null,
      { status: 'manual', reason: '数据不足转人工' });
    return mapCycle(updated ?? cycle);
  }

  const totals = aggregate(adRows);
  const weakMetrics: Array<{ metric: string; value: number }> = [];
  if (totals.ctr < 3) weakMetrics.push({ metric: 'ctr', value: totals.ctr });
  if (totals.cvr < 2) weakMetrics.push({ metric: 'cvr', value: totals.cvr });
  if (totals.roas < 2) weakMetrics.push({ metric: 'roas', value: totals.roas });
  if (totals.avgWatchTime < 12) weakMetrics.push({ metric: 'avg_watch_time', value: totals.avgWatchTime });

  const range = { from: since, to: today };
  const evidence = weakMetrics.map(w => ({
    metric: w.metric,
    value: w.value,
    range,
  }));

  let conclusion = weakMetrics.length > 0
    ? `主要短板集中在 ${weakMetrics.map(w => w.metric).join('、')}，建议优先优化素材钩子与转化承接`
    : '各项指标处于健康区间，未发现显著低表现链路';
  let confidence = weakMetrics.length > 0 ? 0.62 : 0.5;

  const prompt = [
    '你是电商投放失败归因专家。基于以下指标输出严格 JSON：',
    '{"conclusion":"可检验的归因结论","confidence":0.6,"evidence":[{"metric":"roas","value":1.2,"range":{"from":"","to":""}}]}',
    `指标：${JSON.stringify(totals)}`,
    `低表现指标：${JSON.stringify(weakMetrics)}`,
    '要求：结论必须可被后续优化提案验证，不得空泛。',
  ].join('\n');
  const text = await callGatewayLLM(
    prompt,
    '你是严谨的电商投放归因专家，只输出 JSON。',
    authHeader,
    { action: 'run_attribution', cycleId },
  );
  const llm = extractJson<{ conclusion?: string; confidence?: number; evidence?: unknown[] }>(text);
  if (llm && typeof llm.conclusion === 'string' && llm.conclusion.trim()) {
    conclusion = llm.conclusion.trim();
    if (typeof llm.confidence === 'number') confidence = Math.min(1, Math.max(0, llm.confidence));
  }

  const attribution = { conclusion, evidence, confidence, requiresManual: false };
  const { data: updated, error } = await supabase
    .from('rsi_cycles')
    .update({ status: 'attributed', stage: 'proposal', attribution })
    .eq('id', cycleId)
    .eq('user_id', userId)
    .eq('status', 'pending_attribution')
    .select('*')
    .single();
  if (error || !updated) throw new RsiError('归因状态更新失败或存在并发冲突', ERROR_CODES.WRITEBACK_CONFLICT, 409);
  await writeAudit(supabase, userId, 'run_attribution', 'rsi_cycles', cycleId, null, attribution);
  return mapCycle(updated);
}

export async function createProposal(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const cycleId = String(body.cycleId ?? '');
  const evalMetric = String(body.evalMetric ?? '').trim();
  const baselineRef = String(body.baselineRef ?? '').trim();
  const validation = validateProposalInput({
    evalMetric,
    baselineRef,
    passThreshold: body.passThreshold as number | string | null | undefined,
  });
  if (!cycleId || !validation.ok) {
    throw new RsiError(
      `优化提案不完整：eval_metric / baseline_ref / pass_threshold 均为必填（缺失或非法：${validation.missing.join(', ') || 'cycleId'}）`,
      ERROR_CODES.PROPOSAL_INCOMPLETE,
      400,
    );
  }
  const passThreshold = Number(body.passThreshold);

  const { data: cycle } = await supabase
    .from('rsi_cycles')
    .select('*')
    .eq('id', cycleId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!cycle) throw new RsiError('闭环不存在或无权访问', 4040, 404);
  if (cycle.status !== 'attributed') {
    throw new RsiError('仅完成失败归因的闭环可创建优化提案（不可跳步）', ERROR_CODES.INVALID_STATE, 400);
  }

  const { count } = await supabase
    .from('optimization_proposals')
    .select('id', { count: 'exact', head: true })
    .eq('cycle_id', cycleId);
  const proposalVersion = (count ?? 0) + 1;

  const { data, error } = await supabase
    .from('optimization_proposals')
    .insert({
      user_id: userId,
      cycle_id: cycleId,
      proposal_version: proposalVersion,
      target_ref: String(cycle.target_ref),
      eval_metric: evalMetric,
      baseline_ref: baselineRef,
      pass_threshold: passThreshold,
      status: 'awaiting_regression',
      description: body.description ? String(body.description) : null,
    })
    .select('*')
    .single();
  if (error || !data) throw new RsiError(error?.message ?? '创建提案失败', 5000, 500);

  await supabase
    .from('rsi_cycles')
    .update({ status: 'proposal_ready', stage: 'proposal' })
    .eq('id', cycleId)
    .eq('user_id', userId)
    .eq('status', 'attributed');
  await writeAudit(supabase, userId, 'create_proposal', 'optimization_proposals', String(data.id), null, mapProposal(data));
  return mapProposal(data);
}

export function mapRegression(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    proposalId: String(row.proposal_id ?? ''),
    baselineRef: String(row.baseline_ref ?? ''),
    sampleRange: { from: String(row.sample_from ?? ''), to: String(row.sample_to ?? '') },
    result: row.result ?? [],
    conclusion: String(row.conclusion ?? 'failed'),
    degraded: Boolean(row.degraded),
    createdAt: row.created_at,
    finishedAt: row.finished_at ?? null,
  };
}

export async function startShadowRegression(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const proposalId = String(body.proposalId ?? '');
  const { data: proposal } = await supabase
    .from('optimization_proposals')
    .select('*')
    .eq('id', proposalId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!proposal) throw new RsiError('优化提案不存在或无权访问', 4040, 404);
  if (!['awaiting_regression', 'draft'].includes(String(proposal.status))) {
    throw new RsiError('当前提案状态不可启动影子回归', ERROR_CODES.INVALID_STATE, 400);
  }

  const { data: cycle } = await supabase
    .from('rsi_cycles')
    .select('*')
    .eq('id', proposal.cycle_id)
    .eq('user_id', userId)
    .maybeSingle();
  if (!cycle) throw new RsiError('关联闭环不存在', 4040, 404);

  await supabase.from('optimization_proposals')
    .update({ status: 'regressing' })
    .eq('id', proposalId)
    .eq('user_id', userId);
  await supabase.from('rsi_cycles')
    .update({ status: 'regressing', stage: 'regression' })
    .eq('id', proposal.cycle_id)
    .eq('user_id', userId);

  const sampleTo = new Date().toISOString().slice(0, 10);
  const sampleFrom = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const { data: rows } = await supabase
    .from('ad_performance')
    .select('*')
    .eq('user_id', userId)
    .gte('date', sampleFrom)
    .lte('date', sampleTo);
  const adRows = (rows ?? []) as unknown as AdRow[];

  let conclusion: 'passed' | 'failed' = 'failed';
  let results: Array<{ metric: string; candidate: number; baseline: number; significant: boolean }> = [];

  const dates = [...new Set(adRows.map(r => r.date))].sort();
  if (dates.length >= 6) {
    const mid = Math.floor(dates.length / 2);
    const prevDates = new Set(dates.slice(0, mid));
    const currDates = new Set(dates.slice(mid));
    const baseline = aggregate(adRows.filter(r => prevDates.has(r.date)));
    const candidate = aggregate(adRows.filter(r => currDates.has(r.date)));
    const metric = String(proposal.eval_metric);
    const baseVal = metricValue(baseline, metric);
    const candVal = metricValue(candidate, metric);
    const uplift = baseVal > 0 ? (candVal - baseVal) / baseVal : 0;
    const threshold = Math.max(num(proposal.pass_threshold), CONFIG.REGRESSION_PASS_MIN);
    conclusion = uplift >= threshold ? 'passed' : 'failed';
    results = [{
      metric,
      candidate: candVal,
      baseline: baseVal,
      significant: uplift >= threshold,
    }];
  }

  const { data: regression, error } = await supabase
    .from('shadow_regressions')
    .insert({
      user_id: userId,
      proposal_id: proposalId,
      baseline_ref: String(proposal.baseline_ref),
      sample_from: sampleFrom,
      sample_to: sampleTo,
      result: results,
      conclusion,
      degraded: CONFIG.EVALUATOR_MODE !== 'external',
      finished_at: new Date().toISOString(),
    })
    .select('*')
    .single();
  if (error || !regression) throw new RsiError(error?.message ?? '影子回归落库失败', 5000, 500);

  await supabase.from('optimization_proposals')
    .update({ status: conclusion === 'passed' ? 'passed' : 'rejected' })
    .eq('id', proposalId)
    .eq('user_id', userId);
  await supabase.from('rsi_cycles')
    .update({
      status: conclusion === 'passed' ? 'awaiting_approval' : 'regression_failed',
      stage: 'regression',
    })
    .eq('id', proposal.cycle_id)
    .eq('user_id', userId);

  await writeAudit(supabase, userId, 'start_shadow_regression', 'shadow_regressions',
    String(regression.id), null, { proposalId, conclusion, results }, '离线回放评估');
  return mapRegression(regression);
}

async function snapshotAndActivate(
  supabase: SupabaseClient,
  userId: string,
  targetRef: string,
  cycleId: string,
): Promise<number> {
  if (targetRef.startsWith('policy:')) {
    const policyId = targetRef.slice('policy:'.length);
    const { data: policy } = await supabase
      .from('user_policies')
      .select('*')
      .eq('id', policyId)
      .eq('user_id', userId)
      .maybeSingle();
    if (!policy) throw new RsiError('写回目标策略不存在', ERROR_CODES.ROLLBACK_FAILED, 400);
    const nextVersion = num(policy.version, 1) + 1;
    await supabase
      .from('user_policies')
      .update({ status: 'active', version: nextVersion })
      .eq('id', policyId)
      .eq('user_id', userId);
    await supabase.from('user_policy_versions').insert({
      policy_id: policyId,
      user_id: userId,
      version: nextVersion,
      snapshot: {
        title: policy.title,
        content: policy.content,
        scopeScene: policy.scope_scene,
        scopePlatform: policy.scope_platform,
        status: 'active',
      },
      created_by: userId,
    });
    return nextVersion;
  }
  if (targetRef.startsWith('skill:')) {
    const skillId = targetRef.slice('skill:'.length);
    const { data: skill } = await supabase
      .from('skills')
      .select('*')
      .eq('id', skillId)
      .eq('user_id', userId)
      .maybeSingle();
    if (!skill) throw new RsiError('写回目标技能不存在', ERROR_CODES.ROLLBACK_FAILED, 400);
    const nextVersion = num(skill.version, 1) + 1;
    await supabase
      .from('skills')
      .update({ verify_state: 'verified', version: nextVersion })
      .eq('id', skillId)
      .eq('user_id', userId);
    await supabase.from('skill_versions').insert({
      skill_id: skillId,
      user_id: userId,
      version: nextVersion,
      snapshot: {
        name: skill.name,
        scene: skill.scene,
        steps: skill.steps,
        effect: skill.effect,
        verifyState: 'verified',
      },
      created_by: userId,
    });
    return nextVersion;
  }
  const { data: cycle } = await supabase
    .from('rsi_cycles')
    .select('cycle_version')
    .eq('id', cycleId)
    .eq('user_id', userId)
    .maybeSingle();
  return num(cycle?.cycle_version, 1);
}

export async function approveWriteback(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<{ version: number }> {
  const cycleId = String(body.cycleId ?? '');
  const { data: cycle } = await supabase
    .from('rsi_cycles')
    .select('*')
    .eq('id', cycleId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!cycle) throw new RsiError('闭环不存在或无权访问', 4040, 404);

  // 幂等：已写回的重复提交直接返回既有版本，不重复生效
  if (isWritebackIdempotent(String(cycle.status))) {
    return { version: num(cycle.cycle_version, 1) };
  }

  const { data: proposals } = await supabase
    .from('optimization_proposals')
    .select('*')
    .eq('cycle_id', cycleId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1);
  const proposal = proposals?.[0];
  if (!proposal) throw new RsiError('缺少优化提案，无法写回', ERROR_CODES.PROPOSAL_INCOMPLETE, 400);

  const { data: regressions } = await supabase
    .from('shadow_regressions')
    .select('*')
    .eq('proposal_id', proposal.id)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1);
  const regression = regressions?.[0];
  if (!regression || !canWriteback(String(cycle.status), String(regression.conclusion))) {
    throw new RsiError('影子回归未通过或闭环不在待审批状态，禁止写回', ERROR_CODES.REGRESSION_NOT_PASSED, 400);
  }

  // 状态 CAS：仅待审批状态可写回
  const { data: updated, error } = await supabase
    .from('rsi_cycles')
    .update({ status: 'written_back', stage: 'writeback', cycle_version: num(cycle.cycle_version, 1) + 1 })
    .eq('id', cycleId)
    .eq('user_id', userId)
    .eq('status', 'awaiting_approval')
    .select('*');
  if (error) throw new RsiError(error.message, 5000, 500);
  if (!updated || updated.length === 0) {
    throw new RsiError('存在进行中的变更，请稍后重试（写回冲突）', ERROR_CODES.WRITEBACK_CONFLICT, 409);
  }

  const version = await snapshotAndActivate(supabase, userId, String(proposal.target_ref), cycleId);
  await supabase
    .from('optimization_proposals')
    .update({ status: 'written_back' })
    .eq('id', proposal.id)
    .eq('user_id', userId);
  await writeAudit(supabase, userId, 'approve_writeback', 'rsi_cycles', cycleId, null,
    { proposalId: proposal.id, targetRef: proposal.target_ref, version }, '审批通过写回');
  return { version };
}

export async function rollbackWriteback(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<null> {
  const cycleId = String(body.cycleId ?? '');
  const targetVersion = Number(body.targetVersion);
  if (!Number.isFinite(targetVersion)) {
    throw new RsiError('缺少有效的目标版本号', ERROR_CODES.ROLLBACK_FAILED, 400);
  }

  const { data: cycle } = await supabase
    .from('rsi_cycles')
    .select('*')
    .eq('id', cycleId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!cycle) throw new RsiError('闭环不存在或无权访问', 4040, 404);
  if (!['written_back', 'rolled_back'].includes(String(cycle.status))) {
    throw new RsiError('仅已写回的闭环可回滚', ERROR_CODES.ROLLBACK_FAILED, 400);
  }

  const targetRef = String(cycle.target_ref ?? '');
  try {
    if (targetRef.startsWith('policy:')) {
      const policyId = targetRef.slice('policy:'.length);
      const { data: target } = await supabase
        .from('user_policy_versions')
        .select('*')
        .eq('policy_id', policyId)
        .eq('user_id', userId)
        .eq('version', targetVersion)
        .maybeSingle();
      if (!target) throw new RsiError('目标版本快照不存在', ERROR_CODES.ROLLBACK_FAILED, 400);
      const snapshot = target.snapshot as Record<string, unknown>;
      const { data: policy } = await supabase
        .from('user_policies')
        .select('*')
        .eq('id', policyId)
        .eq('user_id', userId)
        .maybeSingle();
      const nextVersion = num(policy?.version, 1) + 1;
      await supabase
        .from('user_policies')
        .update({
          title: String(snapshot.title ?? policy?.title ?? ''),
          content: String(snapshot.content ?? policy?.content ?? ''),
          status: 'active',
          version: nextVersion,
        })
        .eq('id', policyId)
        .eq('user_id', userId);
      await supabase.from('user_policy_versions').insert({
        policy_id: policyId,
        user_id: userId,
        version: nextVersion,
        snapshot: { ...snapshot, restoredFrom: targetVersion },
        created_by: userId,
      });
    } else if (targetRef.startsWith('skill:')) {
      const skillId = targetRef.slice('skill:'.length);
      const { data: target } = await supabase
        .from('skill_versions')
        .select('*')
        .eq('skill_id', skillId)
        .eq('user_id', userId)
        .eq('version', targetVersion)
        .maybeSingle();
      if (!target) throw new RsiError('目标技能版本快照不存在', ERROR_CODES.ROLLBACK_FAILED, 400);
      const snapshot = target.snapshot as Record<string, unknown>;
      const { data: skill } = await supabase
        .from('skills')
        .select('*')
        .eq('id', skillId)
        .eq('user_id', userId)
        .maybeSingle();
      const nextVersion = num(skill?.version, 1) + 1;
      await supabase
        .from('skills')
        .update({
          name: String(snapshot.name ?? skill?.name ?? ''),
          scene: String(snapshot.scene ?? skill?.scene ?? ''),
          steps: snapshot.steps ?? skill?.steps ?? [],
          effect: snapshot.effect ?? skill?.effect ?? null,
          verify_state: 'verified',
          version: nextVersion,
        })
        .eq('id', skillId)
        .eq('user_id', userId);
      await supabase.from('skill_versions').insert({
        skill_id: skillId,
        user_id: userId,
        version: nextVersion,
        snapshot: { ...snapshot, restoredFrom: targetVersion },
        created_by: userId,
      });
    }
  } catch (e) {
    if (e instanceof RsiError) throw e;
    throw new RsiError(e instanceof Error ? e.message : '回滚失败', ERROR_CODES.ROLLBACK_FAILED, 500);
  }

  await supabase
    .from('rsi_cycles')
    .update({ status: 'rolled_back', stage: 'writeback' })
    .eq('id', cycleId)
    .eq('user_id', userId);
  await writeAudit(supabase, userId, 'rollback_writeback', 'rsi_cycles', cycleId, null,
    { targetRef, targetVersion }, '版本回滚');
  return null;
}