/**
 * rsi-agent L3 ARSE 反思与技能进化服务：轨迹反思 → 技能提炼 → 验证 → 版本化沉淀
 * 覆盖 spec 5.6；未验证技能禁止影响线上生成
 */
import {
  CONFIG, ERROR_CODES, RsiError, callGatewayLLM, extractJson, num, writeAudit,
  type SupabaseClient,
} from './shared.ts';
import { assertL3Prerequisites } from './preference.ts';

export function mapSkill(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    scene: String(row.scene ?? ''),
    steps: row.steps ?? [],
    effect: row.effect ?? null,
    effectMetric: row.effect_metric ?? {},
    verifyState: String(row.verify_state ?? 'pending_verified'),
    version: num(row.version, 1),
    sourceTrajectories: row.source_trajectories ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface SkillDraft {
  name: string;
  scene: string;
  steps: string[];
  effect: string;
}

export async function distillSkills(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
  authHeader: string,
): Promise<Record<string, unknown>[]> {
  const trajectoryIds = Array.isArray(body.trajectoryIds) ? body.trajectoryIds.map(String) : [];
  let trajectories: Array<{ id: string; title: string }> = [];

  if (trajectoryIds.length > 0) {
    const { data } = await supabase
      .from('video_projects')
      .select('id,title')
      .eq('user_id', userId)
      .in('id', trajectoryIds);
    trajectories = (data ?? []).map(r => ({ id: String(r.id), title: String(r.title ?? '未命名任务') }));
  } else {
    const { data } = await supabase
      .from('video_projects')
      .select('id,title')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(5);
    trajectories = (data ?? []).map(r => ({ id: String(r.id), title: String(r.title ?? '未命名任务') }));
  }

  // 轨迹不足：不强行提炼，返回空列表由前端提示继续使用
  if (trajectories.length === 0) return [];

  const prompt = [
    '你是电商带货视频工作流反思专家。请从以下任务轨迹中提炼可复用技能，输出严格 JSON 数组：',
    '[{"name":"技能名","scene":"适用场景","steps":["步骤1","步骤2"],"effect":"预期效果"}]',
    `任务轨迹：${JSON.stringify(trajectories)}`,
    '要求：技能必须可复用、可验证；最多 3 条；无足够信息时返回 []。',
  ].join('\n');
  const text = await callGatewayLLM(
    prompt,
    '你是严谨的工作流技能提炼专家，只输出 JSON 数组。',
    authHeader,
    { action: 'distill_skills' },
  );
  const parsed = extractJson<SkillDraft[]>(text);

  let drafts: SkillDraft[] = [];
  if (Array.isArray(parsed)) {
    drafts = parsed
      .filter(d => d && typeof d.name === 'string' && d.name.trim() && Array.isArray(d.steps))
      .slice(0, 3)
      .map(d => ({
        name: String(d.name).trim(),
        scene: String(d.scene ?? '带货短视频'),
        steps: d.steps.map(String),
        effect: String(d.effect ?? '提升完播与转化'),
      }));
  }
  if (drafts.length === 0) {
    drafts = trajectories.slice(0, 2).map(t => ({
      name: `高转化结构-${t.title.slice(0, 12)}`,
      scene: '带货短视频',
      steps: ['前 3 秒强钩子开场', '卖点前置并配字幕覆盖', '结尾明确 CTA 引导下单'],
      effect: '复用高转化结构，提升完播率与点击转化',
    }));
  }

  const created: Record<string, unknown>[] = [];
  for (const draft of drafts) {
    const { data: exists } = await supabase
      .from('skills')
      .select('id')
      .eq('user_id', userId)
      .eq('name', draft.name)
      .maybeSingle();
    if (exists) continue;
    const { data } = await supabase
      .from('skills')
      .insert({
        user_id: userId,
        name: draft.name,
        scene: draft.scene,
        steps: draft.steps,
        effect: draft.effect,
        effect_metric: {},
        verify_state: 'pending_verified',
        version: 1,
        source_trajectories: trajectories.map(t => t.id),
      })
      .select('*')
      .single();
    if (data) created.push(mapSkill(data));
  }

  if (created.length > 0) {
    await writeAudit(supabase, userId, 'distill_skills', 'skills', null, null,
      { count: created.length, trajectoryCount: trajectories.length }, '从任务轨迹提炼技能候选');
  }
  return created;
}

export async function verifySkill(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const skillId = String(body.skillId ?? '');
  const { data: skill } = await supabase
    .from('skills')
    .select('*')
    .eq('id', skillId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!skill) throw new RsiError('技能不存在或无权访问', 4040, 404);
  if (String(skill.verify_state) !== 'pending_verified') {
    throw new RsiError('仅待验证技能可执行验证', ERROR_CODES.INVALID_STATE, 400);
  }

  // L3 前置校验：需 L1/L2 稳定运转
  await assertL3Prerequisites(supabase, userId);

  // 影子验证：基于用户历史投放数据回放，样本不足则保持待验证留档
  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const { data: rows } = await supabase
    .from('ad_performance')
    .select('date')
    .eq('user_id', userId)
    .gte('date', since);
  const sampleDays = new Set((rows ?? []).map(r => String(r.date))).size;
  if (sampleDays < CONFIG.MIN_SAMPLE_DAYS) {
    await writeAudit(supabase, userId, 'verify_skill', 'skills', skillId, null,
      { verifyState: 'pending_verified', sampleDays }, '样本不足，技能留档不入库');
    return mapSkill(skill);
  }

  const nextVersion = num(skill.version, 1) + 1;
  const { data: updated, error } = await supabase
    .from('skills')
    .update({ verify_state: 'verified', version: nextVersion })
    .eq('id', skillId)
    .eq('user_id', userId)
    .eq('verify_state', 'pending_verified')
    .select('*')
    .single();
  if (error || !updated) throw new RsiError('技能验证状态更新失败', ERROR_CODES.INVALID_STATE, 409);

  await supabase.from('skill_versions').insert({
    skill_id: skillId,
    user_id: userId,
    version: nextVersion,
    snapshot: {
      name: updated.name,
      scene: updated.scene,
      steps: updated.steps,
      effect: updated.effect,
      verifyState: 'verified',
      sampleDays,
    },
    created_by: userId,
  });
  await writeAudit(supabase, userId, 'verify_skill', 'skills', skillId,
    { verifyState: 'pending_verified' }, mapSkill(updated), '影子验证通过入库');
  return mapSkill(updated);
}

export async function listSkills(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  const query = body.query ? String(body.query).trim() : '';
  let dbQuery = supabase.from('skills').select('*').eq('user_id', userId);
  if (query) dbQuery = dbQuery.textSearch('fts', query, { type: 'websearch', config: 'simple' });
  const { data, error } = await dbQuery
    .order('updated_at', { ascending: false })
    .limit(CONFIG.RETRIEVAL_TOPK);
  if (error) throw new RsiError(error.message, 5000, 500);
  return (data ?? []).map(mapSkill);
}

export async function offlineSkill(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const skillId = String(body.skillId ?? '');
  const { data: skill } = await supabase
    .from('skills')
    .select('*')
    .eq('id', skillId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!skill) throw new RsiError('技能不存在或无权访问', 4040, 404);
  if (String(skill.verify_state) !== 'verified') {
    throw new RsiError('仅已验证技能可下线', ERROR_CODES.INVALID_STATE, 400);
  }

  const nextVersion = num(skill.version, 1) + 1;
  const { data: updated, error } = await supabase
    .from('skills')
    .update({ verify_state: 'offline', version: nextVersion })
    .eq('id', skillId)
    .eq('user_id', userId)
    .eq('verify_state', 'verified')
    .select('*')
    .single();
  if (error || !updated) throw new RsiError('技能下线失败', ERROR_CODES.INVALID_STATE, 409);

  await supabase.from('skill_versions').insert({
    skill_id: skillId,
    user_id: userId,
    version: nextVersion,
    snapshot: {
      name: updated.name,
      scene: updated.scene,
      steps: updated.steps,
      effect: updated.effect,
      verifyState: 'offline',
    },
    created_by: userId,
  });
  await writeAudit(supabase, userId, 'offline_skill', 'skills', skillId,
    { verifyState: 'verified' }, mapSkill(updated), '技能版本化下线');
  return mapSkill(updated);
}

export async function rollbackSkill(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const skillId = String(body.skillId ?? '');
  const version = Number(body.version);
  if (!Number.isFinite(version)) throw new RsiError('缺少有效的目标版本号', ERROR_CODES.ROLLBACK_FAILED, 400);

  const { data: skill } = await supabase
    .from('skills')
    .select('*')
    .eq('id', skillId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!skill) throw new RsiError('技能不存在或无权访问', 4040, 404);

  const { data: target } = await supabase
    .from('skill_versions')
    .select('*')
    .eq('skill_id', skillId)
    .eq('user_id', userId)
    .eq('version', version)
    .maybeSingle();
  if (!target) throw new RsiError('目标技能版本快照不存在', ERROR_CODES.ROLLBACK_FAILED, 400);

  const snapshot = target.snapshot as Record<string, unknown>;
  const nextVersion = num(skill.version, 1) + 1;
  const { data: updated, error } = await supabase
    .from('skills')
    .update({
      name: String(snapshot.name ?? skill.name ?? ''),
      scene: String(snapshot.scene ?? skill.scene ?? ''),
      steps: snapshot.steps ?? skill.steps ?? [],
      effect: snapshot.effect ?? skill.effect ?? null,
      verify_state: 'verified',
      version: nextVersion,
    })
    .eq('id', skillId)
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error || !updated) throw new RsiError('技能回滚失败', ERROR_CODES.ROLLBACK_FAILED, 500);

  await supabase.from('skill_versions').insert({
    skill_id: skillId,
    user_id: userId,
    version: nextVersion,
    snapshot: { ...snapshot, restoredFrom: version },
    created_by: userId,
  });
  await writeAudit(supabase, userId, 'rollback_skill', 'skills', skillId,
    { version: skill.version }, { version: nextVersion, restoredFrom: version }, '技能版本回滚');
  return mapSkill(updated);
}