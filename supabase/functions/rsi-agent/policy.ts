/**
 * rsi-agent L1 MAPL 用户级策略服务：候选 → 已确认 → 待审批 → 已生效 → 已回滚
 * 覆盖 spec 5.4；候选态禁止影响正式生成，版本号单调递增
 */
import {
  CONFIG, ERROR_CODES, RsiError, writeAudit, type SupabaseClient,
} from './shared.ts';

export function mapPolicy(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    ownerType: String(row.owner_type ?? 'user'),
    ownerId: String(row.owner_id ?? ''),
    scopeScene: row.scope_scene ?? null,
    scopePlatform: row.scope_platform ?? null,
    title: String(row.title ?? ''),
    content: String(row.content ?? ''),
    status: String(row.status ?? 'candidate'),
    version: Number(row.version ?? 1),
    source: row.source ?? 'inferred',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const FALLBACK_POLICIES: Record<string, unknown>[] = [
  {
    id: 'fallback_style',
    ownerType: 'user',
    ownerId: '',
    scopeScene: null,
    scopePlatform: null,
    title: '通用内容风格策略',
    content: '采用平台通用高转化结构：前 3 秒强钩子、卖点前置、字幕覆盖、结尾明确 CTA',
    status: 'active',
    version: 0,
    source: 'fallback',
    fallback: true,
  },
  {
    id: 'fallback_pacing',
    ownerType: 'user',
    ownerId: '',
    scopeScene: null,
    scopePlatform: null,
    title: '通用节奏策略',
    content: '单镜头不超过 2 秒，总时长控制在 30 秒内，BGM 选择 120BPM 以上',
    status: 'active',
    version: 0,
    source: 'fallback',
    fallback: true,
  },
];

export async function inferPolicies(
  supabase: SupabaseClient,
  userId: string,
): Promise<Record<string, unknown>[]> {
  const { data: prefs } = await supabase
    .from('user_style_preferences')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();

  const candidates: Array<{ title: string; content: string }> = [];
  if (Array.isArray(prefs?.preferred_styles) && prefs.preferred_styles.length > 0) {
    candidates.push({
      title: '内容风格偏好',
      content: `偏好风格：${prefs.preferred_styles.join('、')}；生成时优先匹配该风格`,
    });
  }
  if (Array.isArray(prefs?.preferred_tones) && prefs.preferred_tones.length > 0) {
    candidates.push({
      title: '表达语气偏好',
      content: `偏好语气：${prefs.preferred_tones.join('、')}；脚本口播需保持该语气`,
    });
  }
  if (Array.isArray(prefs?.preferred_hooks) && prefs.preferred_hooks.length > 0) {
    candidates.push({
      title: '开头钩子偏好',
      content: `偏好钩子：${prefs.preferred_hooks.join('、')}；前 3 秒优先采用`,
    });
  }
  if (Array.isArray(prefs?.cta_patterns) && prefs.cta_patterns.length > 0) {
    candidates.push({
      title: 'CTA 行动号召偏好',
      content: `偏好 CTA：${prefs.cta_patterns.join('、')}；结尾按该模式引导下单`,
    });
  }
  if (candidates.length === 0) {
    candidates.push({
      title: '通用内容偏好',
      content: '暂无显性偏好记录，先采用平台通用带货风格，随使用持续学习',
    });
  }

  const created: Record<string, unknown>[] = [];
  for (const candidate of candidates) {
    const { data: exists } = await supabase
      .from('user_policies')
      .select('id')
      .eq('user_id', userId)
      .eq('title', candidate.title)
      .maybeSingle();
    if (exists) continue;
    const { data } = await supabase
      .from('user_policies')
      .insert({
        user_id: userId,
        owner_type: 'user',
        owner_id: userId,
        scope_scene: null,
        scope_platform: null,
        title: candidate.title,
        content: candidate.content,
        status: 'candidate',
        version: 1,
        source: 'inferred',
      })
      .select('*')
      .single();
    if (data) created.push(mapPolicy(data));
  }

  if (created.length > 0) {
    await writeAudit(supabase, userId, 'infer_policies', 'user_policies', null, null,
      { count: created.length }, '从用户偏好归纳候选策略');
  }

  const { data: all } = await supabase
    .from('user_policies')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(CONFIG.RETRIEVAL_TOPK);
  return (all ?? []).map(mapPolicy);
}

export async function listPolicies(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  const keyword = body.keyword ? String(body.keyword).trim() : '';
  const scene = body.scene ? String(body.scene) : '';
  const platform = body.platform ? String(body.platform) : '';

  let query = supabase.from('user_policies').select('*').eq('user_id', userId);
  if (scene) query = query.eq('scope_scene', scene);
  if (platform) query = query.eq('scope_platform', platform);
  if (keyword) query = query.textSearch('fts', keyword, { type: 'websearch', config: 'simple' });

  const { data, error } = await query
    .order('updated_at', { ascending: false })
    .limit(CONFIG.RETRIEVAL_TOPK);
  if (error) throw new RsiError(error.message, 5000, 500);

  if (!data || data.length === 0) {
    // 无命中降级通用策略并标记 fallback，避免空结果中断生成链路
    return FALLBACK_POLICIES.filter(p => !scene || !platform);
  }
  return data.map(mapPolicy);
}

async function loadOwnPolicy(
  supabase: SupabaseClient,
  userId: string,
  id: string,
): Promise<Record<string, unknown>> {
  const { data: policy } = await supabase
    .from('user_policies')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (!policy) throw new RsiError('策略不存在', 4040, 404);
  if (String(policy.user_id) !== userId || String(policy.owner_type) !== 'user') {
    throw new RsiError('无权访问他人策略（用户隔离）', ERROR_CODES.POLICY_ISOLATION, 403);
  }
  return policy;
}

export async function confirmPolicy(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const id = String(body.id ?? '');
  const policy = await loadOwnPolicy(supabase, userId, id);
  if (String(policy.status) !== 'candidate') {
    throw new RsiError('仅候选态策略可确认', ERROR_CODES.INVALID_STATE, 400);
  }
  const edits = (body.edits ?? {}) as Record<string, unknown>;
  const patch: Record<string, unknown> = { status: 'confirmed' };
  if (typeof edits.title === 'string' && edits.title.trim()) patch.title = edits.title.trim();
  if (typeof edits.content === 'string') patch.content = edits.content;
  if ('scopeScene' in edits) patch.scope_scene = edits.scopeScene;
  if ('scopePlatform' in edits) patch.scope_platform = edits.scopePlatform;

  const { data, error } = await supabase
    .from('user_policies')
    .update(patch)
    .eq('id', id)
    .eq('user_id', userId)
    .eq('status', 'candidate')
    .select('*')
    .single();
  if (error || !data) throw new RsiError('策略确认失败或状态已变化', ERROR_CODES.INVALID_STATE, 409);
  await writeAudit(supabase, userId, 'confirm_policy', 'user_policies', id, null, mapPolicy(data));
  return mapPolicy(data);
}

export async function submitPolicyForApproval(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const id = String(body.id ?? '');
  const policy = await loadOwnPolicy(supabase, userId, id);
  if (String(policy.status) !== 'confirmed') {
    throw new RsiError('仅已确认策略可提交审批', ERROR_CODES.INVALID_STATE, 400);
  }
  const { data, error } = await supabase
    .from('user_policies')
    .update({ status: 'pending_approval' })
    .eq('id', id)
    .eq('user_id', userId)
    .eq('status', 'confirmed')
    .select('*')
    .single();
  if (error || !data) throw new RsiError('提交审批失败或状态已变化', ERROR_CODES.INVALID_STATE, 409);
  await writeAudit(supabase, userId, 'submit_policy_for_approval', 'user_policies', id, null, mapPolicy(data));
  return mapPolicy(data);
}

export async function approvePolicy(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const id = String(body.id ?? '');
  const policy = await loadOwnPolicy(supabase, userId, id);
  if (String(policy.status) !== 'pending_approval') {
    throw new RsiError('仅待审批策略可审批通过', ERROR_CODES.INVALID_STATE, 400);
  }
  const nextVersion = Number(policy.version ?? 1) + 1;
  const { data, error } = await supabase
    .from('user_policies')
    .update({ status: 'active', version: nextVersion })
    .eq('id', id)
    .eq('user_id', userId)
    .eq('status', 'pending_approval')
    .select('*')
    .single();
  if (error || !data) throw new RsiError('审批失败或状态已变化', ERROR_CODES.INVALID_STATE, 409);

  await supabase.from('user_policy_versions').insert({
    policy_id: id,
    user_id: userId,
    version: nextVersion,
    snapshot: {
      title: data.title,
      content: data.content,
      scopeScene: data.scope_scene,
      scopePlatform: data.scope_platform,
      status: 'active',
    },
    created_by: userId,
  });
  await writeAudit(supabase, userId, 'approve_policy', 'user_policies', id, null, mapPolicy(data));
  return mapPolicy(data);
}

export async function rollbackPolicy(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const id = String(body.id ?? '');
  const version = Number(body.version);
  if (!Number.isFinite(version)) throw new RsiError('缺少有效的目标版本号', ERROR_CODES.ROLLBACK_FAILED, 400);

  const policy = await loadOwnPolicy(supabase, userId, id);
  const { data: target } = await supabase
    .from('user_policy_versions')
    .select('*')
    .eq('policy_id', id)
    .eq('user_id', userId)
    .eq('version', version)
    .maybeSingle();
  if (!target) throw new RsiError('目标版本快照不存在', ERROR_CODES.ROLLBACK_FAILED, 400);

  const snapshot = target.snapshot as Record<string, unknown>;
  const nextVersion = Number(policy.version ?? 1) + 1;
  const { data, error } = await supabase
    .from('user_policies')
    .update({
      title: String(snapshot.title ?? policy.title ?? ''),
      content: String(snapshot.content ?? policy.content ?? ''),
      scope_scene: snapshot.scopeScene ?? policy.scope_scene ?? null,
      scope_platform: snapshot.scopePlatform ?? policy.scope_platform ?? null,
      status: 'active',
      version: nextVersion,
    })
    .eq('id', id)
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error || !data) throw new RsiError('策略回滚失败', ERROR_CODES.ROLLBACK_FAILED, 500);

  await supabase.from('user_policy_versions').insert({
    policy_id: id,
    user_id: userId,
    version: nextVersion,
    snapshot: { ...snapshot, restoredFrom: version },
    created_by: userId,
  });
  await writeAudit(supabase, userId, 'rollback_policy', 'user_policies', id,
    { version: policy.version }, { version: nextVersion, restoredFrom: version }, '策略版本回滚');
  return mapPolicy(data);
}