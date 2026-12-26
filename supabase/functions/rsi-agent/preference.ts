/**
 * rsi-agent L2 PLRM 偏好学习服务：偏好证据、奖励模型、个性化适配
 * 覆盖 spec 5.5；仅使用本用户/本团队数据，禁止跨用户私有学习
 */
import {
  CONFIG, ERROR_CODES, RsiError, writeAudit, type SupabaseClient,
} from './shared.ts';

export function mapEvidence(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    kind: String(row.kind ?? 'adopt'),
    polarity: String(row.polarity ?? 'positive'),
    sourceTaskId: row.source_task_id ?? null,
    sourceSuggestionId: row.source_suggestion_id ?? null,
    payload: row.payload ?? {},
    occurredAt: row.occurred_at ?? row.created_at,
  };
}

export function mapRewardModel(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    coldStart: Boolean(row.cold_start),
    evidenceCount: Number(row.evidence_count ?? 0),
    ranking: row.ranking ?? [],
    updatedAt: row.updated_at,
  };
}

export function mapAdapter(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    scope: String(row.scope ?? 'user'),
    name: String(row.name ?? '个性化风格适配'),
    enabled: Boolean(row.enabled),
    activeVersion: Number(row.active_version ?? 1),
    fallbackVersion: row.fallback_version === null || row.fallback_version === undefined
      ? null
      : Number(row.fallback_version),
    updatedAt: row.updated_at,
  };
}

/** L2 前置校验：需先具备已生效的 L1 用户级策略与偏好证据 */
export async function assertL2Prerequisites(supabase: SupabaseClient, userId: string): Promise<void> {
  const { count: activePolicies } = await supabase
    .from('user_policies')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('status', 'active');
  if (!activePolicies || activePolicies < 1) {
    throw new RsiError(
      '尚不能启用 L2：请先在 L1 完成至少一条用户级策略的确认与审批生效',
      ERROR_CODES.PREREQUISITE_NOT_MET,
      400,
    );
  }

  const { count: evidenceCount } = await supabase
    .from('preference_evidence')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (!evidenceCount || evidenceCount < 1) {
    throw new RsiError(
      '尚不能启用 L2：请先通过采纳/忽略等行为积累偏好证据',
      ERROR_CODES.PREREQUISITE_NOT_MET,
      400,
    );
  }
}

/** L3 前置校验：需 L1/L2 稳定运转 */
export async function assertL3Prerequisites(supabase: SupabaseClient, userId: string): Promise<void> {
  const { count: activePolicies } = await supabase
    .from('user_policies')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('status', 'active');
  if (!activePolicies || activePolicies < 1) {
    throw new RsiError(
      '尚不能启用 L3：需先稳定运转 L1 用户级策略',
      ERROR_CODES.PREREQUISITE_NOT_MET,
      400,
    );
  }
  const { count: evidenceCount } = await supabase
    .from('preference_evidence')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (!evidenceCount || evidenceCount < 3) {
    throw new RsiError(
      '尚不能启用 L3：需先积累足够的 L2 偏好证据并完成奖励模型评估',
      ERROR_CODES.PREREQUISITE_NOT_MET,
      400,
    );
  }
}

export async function listEvidence(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  let query = supabase.from('preference_evidence').select('*').eq('user_id', userId);
  if (body.kind) query = query.eq('kind', String(body.kind));
  if (body.polarity) query = query.eq('polarity', String(body.polarity));
  if (body.from) query = query.gte('occurred_at', String(body.from));
  if (body.to) query = query.lte('occurred_at', String(body.to));

  const { data, error } = await query.order('occurred_at', { ascending: false }).limit(200);
  if (error) throw new RsiError(error.message, 5000, 500);
  return (data ?? []).map(mapEvidence);
}

export async function getRewardModel(
  supabase: SupabaseClient,
  userId: string,
): Promise<Record<string, unknown>> {
  const { count } = await supabase
    .from('preference_evidence')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  const evidenceCount = count ?? 0;

  const { data: evidenceRows } = await supabase
    .from('preference_evidence')
    .select('kind,polarity,payload,occurred_at')
    .eq('user_id', userId)
    .order('occurred_at', { ascending: false })
    .limit(200);

  // 时效加权：近 30 天权重 1.0，30~90 天 0.6，更早 0.3
  const now = Date.now();
  const weights: Record<string, number> = { adopt: 1, select: 0.8, modify: 0.6, retry: 0.2, abandon: -0.8 };
  const scoreMap = new Map<string, number>();
  for (const row of evidenceRows ?? []) {
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const item = String(payload.style ?? payload.qualityMetric ?? row.kind ?? 'general');
    const ageDays = (now - new Date(String(row.occurred_at ?? now)).getTime()) / 86400000;
    const recency = ageDays <= 30 ? 1 : ageDays <= 90 ? 0.6 : 0.3;
    const polarity = row.polarity === 'negative' ? -1 : 1;
    const base = Math.abs(weights[String(row.kind)] ?? 0.3) * polarity;
    if (payload.suppress === true) continue;
    scoreMap.set(item, (scoreMap.get(item) ?? 0) + base * recency);
  }
  const coldStart = evidenceCount < CONFIG.REWARD_MIN_EVIDENCE;
  const ranking = coldStart
    ? [
      { item: '通用高转化结构', score: 1 },
      { item: '通用快节奏钩子', score: 0.9 },
    ]
    : [...scoreMap.entries()]
      .map(([item, score]) => ({ item, score: Math.round(score * 100) / 100 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);

  const { data: existing } = await supabase
    .from('reward_models')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  let model: Record<string, unknown>;
  if (existing) {
    const { data } = await supabase
      .from('reward_models')
      .update({ cold_start: coldStart, evidence_count: evidenceCount, ranking })
      .eq('id', existing.id)
      .eq('user_id', userId)
      .select('*')
      .single();
    model = data ?? existing;
  } else {
    const { data } = await supabase
      .from('reward_models')
      .insert({ user_id: userId, cold_start: coldStart, evidence_count: evidenceCount, ranking })
      .select('*')
      .single();
    model = data ?? { id: 'local', cold_start: coldStart, evidence_count: evidenceCount, ranking };
  }
  return mapRewardModel(model);
}

export async function listAdapters(
  supabase: SupabaseClient,
  userId: string,
): Promise<Record<string, unknown>[]> {
  const { data, error } = await supabase
    .from('personalization_adapters')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw new RsiError(error.message, 5000, 500);
  if (data && data.length > 0) return data.map(mapAdapter);

  // 首次访问：创建默认未启用适配器，保证前端有稳定入口
  const { data: created } = await supabase
    .from('personalization_adapters')
    .insert({
      user_id: userId,
      scope: 'user',
      name: '个性化风格适配',
      enabled: false,
      active_version: 1,
    })
    .select('*')
    .single();
  return created ? [mapAdapter(created)] : [];
}

export async function toggleAdapter(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const adapterId = String(body.adapterId ?? '');
  const enabled = Boolean(body.enabled);
  if (!adapterId) throw new RsiError('缺少 adapterId', ERROR_CODES.INVALID_RANGE, 400);

  const { data: adapter } = await supabase
    .from('personalization_adapters')
    .select('*')
    .eq('id', adapterId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!adapter) throw new RsiError('个性化适配不存在或无权访问', 4040, 404);

  if (enabled) await assertL2Prerequisites(supabase, userId);

  const { data, error } = await supabase
    .from('personalization_adapters')
    .update({
      enabled,
      fallback_version: enabled ? Number(adapter.active_version ?? 1) : null,
    })
    .eq('id', adapterId)
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error || !data) throw new RsiError(error?.message ?? '适配器状态更新失败', 5000, 500);
  await writeAudit(supabase, userId, enabled ? 'enable_adapter' : 'disable_adapter',
    'personalization_adapters', adapterId, { enabled: adapter.enabled }, mapAdapter(data));
  return mapAdapter(data);
}

export async function clearMyPreferences(
  supabase: SupabaseClient,
  userId: string,
): Promise<null> {
  await supabase.from('preference_evidence').delete().eq('user_id', userId);
  await supabase.from('reward_models').delete().eq('user_id', userId);
  await writeAudit(supabase, userId, 'clear_my_preferences', 'preference_evidence', null, null,
    { cleared: true }, '用户主动清除本人偏好数据');
  return null;
}