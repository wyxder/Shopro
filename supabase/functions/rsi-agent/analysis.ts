/**
 * rsi-agent 智能分析域：视频数据智能分析 + 智能决策建议
 * 覆盖 spec 5.1 / 5.2
 */
import {
  CONFIG, ERROR_CODES, RsiError, UUID_RE, callGatewayLLM, extractJson, num, round2,
  type SupabaseClient,
} from './shared.ts';
import { detectAnomalyChange, feedbackToEvidence, type FeedbackInput } from './logic.ts';

interface AdRow {
  platform: string;
  date: string;
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
  revenue: number;
  play_count: number;
  avg_watch_time: number;
  ctr: number;
  cvr: number;
  roas: number;
}

interface Totals {
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
  revenue: number;
  playCount: number;
  avgWatchTime: number;
  ctr: number;
  cvr: number;
  roas: number;
}

interface MetricEvidenceLike {
  metric: string;
  value: number;
  baseline?: number;
  changePct?: number;
  range: { from: string; to: string };
  platform?: string;
}

interface AnomalyLike {
  metric: MetricEvidenceLike;
  reasonHint: string;
}

interface ReportLike {
  jobId: string;
  status: string;
  statistics: { from: string; to: string; refreshedAt: string };
  dataQuality: { incomplete: boolean; missingPlatforms: string[]; note?: string | null };
  summary: string;
  anomalies: AnomalyLike[];
  sufficientData: boolean;
  metrics: Record<string, number>;
}

interface DraftSuggestion {
  action: string;
  priority: 'high' | 'medium' | 'low';
  evidence: MetricEvidenceLike[];
  expectedImpact: { lowPct: number; highPct: number; confidence: number };
  qualityMetric: 'completion_rate' | 'ctr' | 'cvr' | 'roas';
  conflictGroup?: string | null;
  conflictNote?: string | null;
}

export function aggregateRows(rows: AdRow[]): Totals {
  const acc = rows.reduce((a, r) => {
    a.impressions += num(r.impressions);
    a.clicks += num(r.clicks);
    a.conversions += num(r.conversions);
    a.spend += num(r.spend);
    a.revenue += num(r.revenue);
    a.playCount += num(r.play_count);
    a.avgWatchTime += num(r.avg_watch_time);
    return a;
  }, {
    impressions: 0, clicks: 0, conversions: 0, spend: 0,
    revenue: 0, playCount: 0, avgWatchTime: 0,
  });

  const days = new Set(rows.map(r => r.date)).size || 1;
  return {
    impressions: acc.impressions,
    clicks: acc.clicks,
    conversions: acc.conversions,
    spend: round2(acc.spend),
    revenue: round2(acc.revenue),
    playCount: acc.playCount,
    avgWatchTime: round2(acc.avgWatchTime / days),
    ctr: acc.impressions > 0 ? round2((acc.clicks / acc.impressions) * 100) : 0,
    cvr: acc.clicks > 0 ? round2((acc.conversions / acc.clicks) * 100) : 0,
    roas: acc.spend > 0 ? round2(acc.revenue / acc.spend) : 0,
  };
}

function totalsToMetrics(t: Totals): Record<string, number> {
  return {
    impressions: t.impressions,
    clicks: t.clicks,
    conversions: t.conversions,
    spend: t.spend,
    revenue: t.revenue,
    play_count: t.playCount,
    avg_watch_time: t.avgWatchTime,
    ctr: t.ctr,
    cvr: t.cvr,
    roas: t.roas,
  };
}

function buildAnomalies(rows: AdRow[]): AnomalyLike[] {
  const dates = [...new Set(rows.map(r => r.date))].sort();
  if (dates.length < 4) return [];

  const mid = Math.floor(dates.length / 2);
  const prevDates = new Set(dates.slice(0, mid));
  const currDates = new Set(dates.slice(mid));
  const prev = aggregateRows(rows.filter(r => prevDates.has(r.date)));
  const curr = aggregateRows(rows.filter(r => currDates.has(r.date)));
  const range = { from: dates[0], to: dates[dates.length - 1] };

  const pairs: Array<[string, number, number]> = [
    ['impressions', prev.impressions, curr.impressions],
    ['clicks', prev.clicks, curr.clicks],
    ['conversions', prev.conversions, curr.conversions],
    ['spend', prev.spend, curr.spend],
    ['revenue', prev.revenue, curr.revenue],
    ['ctr', prev.ctr, curr.ctr],
    ['cvr', prev.cvr, curr.cvr],
    ['roas', prev.roas, curr.roas],
  ];

  const anomalies: AnomalyLike[] = [];
  for (const [metric, baseline, value] of pairs) {
    if (!baseline) continue;
    const { changePct, anomalous } = detectAnomalyChange(baseline, value, CONFIG.ANOMALY_THRESHOLD_PCT);
    if (anomalous) {
      anomalies.push({
        metric: { metric, value, baseline, changePct, range },
        reasonHint: changePct < 0
          ? `${metric} 环比下降 ${Math.abs(changePct)}%，建议排查素材疲劳、出价与竞品节奏`
          : `${metric} 环比上升 ${changePct}%，建议关注放量持续性与转化承接`,
      });
    }
  }
  return anomalies.slice(0, 8);
}

function buildLocalSummary(
  totals: Totals,
  anomalies: AnomalyLike[],
  sufficientData: boolean,
  missingPlatforms: string[],
): string {
  if (!sufficientData) {
    return '数据不足，仅供参考：当前时间窗内有效样本天数未达阈值，暂不产出确定性结论，建议延长统计周期或补充授权渠道。';
  }
  const parts = [
    `本期累计曝光 ${totals.impressions}、点击 ${totals.clicks}、转化 ${totals.conversions}`,
    `CTR ${totals.ctr}%、CVR ${totals.cvr}%、ROAS ${totals.roas}`,
  ];
  if (anomalies.length > 0) {
    parts.push(`识别到 ${anomalies.length} 项环比异常（${anomalies.map(a => a.metric.metric).join('、')}）`);
  }
  if (missingPlatforms.length > 0) {
    parts.push(`缺失渠道：${missingPlatforms.join('、')}`);
  }
  return `${parts.join('；')}。`;
}

async function loadReportRow(supabase: SupabaseClient, jobId: string, userId: string) {
  const { data: job, error: jobErr } = await supabase
    .from('analysis_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('user_id', userId)
    .maybeSingle();
  if (jobErr) throw new RsiError(jobErr.message, 5000, 500);
  if (!job) throw new RsiError('分析任务不存在或无权访问', 4040, 404);

  const { data: reports } = await supabase
    .from('analysis_reports')
    .select('*')
    .eq('job_id', jobId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1);
  return { job, report: reports?.[0] ?? null };
}

function mapReport(job: Record<string, unknown>, report: Record<string, unknown> | null): ReportLike {
  const statistics = {
    from: String(report?.statistics_from ?? job.date_from ?? ''),
    to: String(report?.statistics_to ?? job.date_to ?? ''),
    refreshedAt: String(report?.refreshed_at ?? job.updated_at ?? new Date().toISOString()),
  };
  const dataQuality = (report?.data_quality ?? {
    incomplete: true,
    missingPlatforms: [],
    note: '报告生成中，请稍候',
  }) as ReportLike['dataQuality'];

  return {
    jobId: String(job.id),
    status: String(job.status ?? 'pending'),
    statistics,
    dataQuality,
    summary: String(report?.summary ?? (job.status === 'running' ? '正在分析中，请稍候…' : '')),
    anomalies: (report?.anomalies ?? []) as AnomalyLike[],
    sufficientData: Boolean(report?.sufficient_data ?? false),
    metrics: (report?.metrics ?? {}) as Record<string, number>,
  };
}

export async function analyzeVideoData(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
  authHeader: string,
): Promise<{ job: { id: string; status: string } }> {
  const platforms = Array.isArray(body.platforms) ? body.platforms.map(String) : [];
  const dateFrom = String(body.dateFrom ?? '');
  const dateTo = String(body.dateTo ?? '');
  const projectId = body.projectId ? String(body.projectId) : null;

  if (platforms.length === 0) {
    throw new RsiError('请先完成至少一个平台的账号授权后再发起智能分析', ERROR_CODES.AUTH_REQUIRED, 400);
  }
  if (!dateFrom || !dateTo || dateFrom > dateTo) {
    throw new RsiError('时间范围非法：开始日期不得晚于结束日期', ERROR_CODES.INVALID_RANGE, 400);
  }

  const { data: job, error: jobErr } = await supabase
    .from('analysis_jobs')
    .insert({
      user_id: userId,
      project_id: projectId,
      platforms,
      date_from: dateFrom,
      date_to: dateTo,
      status: 'pending',
    })
    .select('*')
    .single();
  if (jobErr || !job) throw new RsiError(jobErr?.message ?? '创建分析任务失败', 5000, 500);

  await supabase
    .from('analysis_jobs')
    .update({ status: 'running', started_at: new Date().toISOString() })
    .eq('id', job.id);

  try {
    let query = supabase
      .from('ad_performance')
      .select('*')
      .eq('user_id', userId)
      .gte('date', dateFrom)
      .lte('date', dateTo)
      .in('platform', platforms);
    if (projectId && UUID_RE.test(projectId)) query = query.eq('project_id', projectId);

    const { data: rows, error: rowsErr } = await query;
    if (rowsErr) throw new Error(rowsErr.message);

    const adRows = (rows ?? []) as unknown as AdRow[];
    const presentPlatforms = new Set(adRows.map(r => r.platform));
    const missingPlatforms = platforms.filter(p => !presentPlatforms.has(p));
    const uniqueDays = new Set(adRows.map(r => r.date)).size;
    const sufficientData = adRows.length > 0 && uniqueDays >= CONFIG.MIN_SAMPLE_DAYS;
    const totals = aggregateRows(adRows);
    const metrics = totalsToMetrics(totals);
    const anomalies = buildAnomalies(adRows);

    // LLM 诊断（经 ai-assistant 网关；超时降级为本地摘要）
    let summary = '';
    const prompt = [
      '你是电商短视频投放数据分析师。请基于以下多平台投放指标摘要输出严格 JSON：',
      '{"summary":"120字以内中文诊断结论","anomalyHints":[{"metric":"roas","reasonHint":"原因线索"}]}',
      `时间窗：${dateFrom} ~ ${dateTo}`,
      `指标摘要：${JSON.stringify(metrics)}`,
      `环比异常：${JSON.stringify(anomalies.map(a => a.metric))}`,
      `数据质量：sufficientData=${sufficientData}，缺失渠道=${missingPlatforms.join('、') || '无'}`,
      '要求：数据不足时必须说明“数据不足，仅供参考”，禁止编造绝对值。',
    ].join('\n');
    const llmText = await callGatewayLLM(
      prompt,
      '你是严谨的电商投放数据分析师，只输出 JSON。',
      authHeader,
      { action: 'analyze_video_data', platforms },
    );
    const llmResult = extractJson<{ summary?: string; anomalyHints?: Array<{ metric?: string; reasonHint?: string }> }>(llmText);
    if (llmResult && typeof llmResult.summary === 'string' && llmResult.summary.trim()) {
      summary = llmResult.summary.trim();
      if (Array.isArray(llmResult.anomalyHints)) {
        for (const hint of llmResult.anomalyHints) {
          const hit = anomalies.find(a => a.metric.metric === hint.metric);
          if (hit && hint.reasonHint) hit.reasonHint = String(hint.reasonHint);
        }
      }
    }
    if (!summary) summary = buildLocalSummary(totals, anomalies, sufficientData, missingPlatforms);

    const { error: reportErr } = await supabase.from('analysis_reports').insert({
      user_id: userId,
      job_id: job.id,
      statistics_from: dateFrom,
      statistics_to: dateTo,
      refreshed_at: new Date().toISOString(),
      sufficient_data: sufficientData,
      data_quality: {
        incomplete: missingPlatforms.length > 0 || !sufficientData,
        missingPlatforms,
        note: !sufficientData ? '有效样本天数不足，结论仅供参考' : null,
      },
      summary,
      anomalies,
      metrics,
    });
    if (reportErr) throw new Error(reportErr.message);

    const finalStatus = adRows.length === 0
      ? 'partial'
      : (missingPlatforms.length > 0 || !sufficientData ? 'partial' : 'success');

    await supabase
      .from('analysis_jobs')
      .update({
        status: finalStatus,
        finished_at: new Date().toISOString(),
        error_message: adRows.length === 0 ? '未获取到有效投放数据' : null,
      })
      .eq('id', job.id);

    return { job: { id: String(job.id), status: finalStatus } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : '分析执行失败';
    await supabase
      .from('analysis_jobs')
      .update({ status: 'failed', finished_at: new Date().toISOString(), error_message: msg })
      .eq('id', job.id);
    if (e instanceof RsiError) throw e;
    throw new RsiError(msg, 5000, 500);
  }
}

export async function getAnalysisReport(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<ReportLike> {
  const jobId = String(body.jobId ?? '');
  if (!jobId) throw new RsiError('缺少 jobId', ERROR_CODES.INVALID_RANGE, 400);
  const { job, report } = await loadReportRow(supabase, jobId, userId);
  return mapReport(job, report);
}

function buildRuleSuggestions(report: ReportLike): DraftSuggestion[] {
  const metrics = report.metrics ?? {};
  const range = { from: report.statistics.from, to: report.statistics.to };
  const list: DraftSuggestion[] = [];

  if (num(metrics.ctr) < 3) {
    list.push({
      action: '重做视频前 3 秒封面与标题钩子，强化利益点前置',
      priority: 'high',
      evidence: [{ metric: 'ctr', value: num(metrics.ctr), range }],
      expectedImpact: { lowPct: 10, highPct: 25, confidence: 0.62 },
      qualityMetric: 'ctr',
    });
  }
  if (num(metrics.cvr) < 2) {
    list.push({
      action: '优化商品详情承接与 CTA 位置，在视频 60% 进度加入购买引导',
      priority: 'high',
      evidence: [{ metric: 'cvr', value: num(metrics.cvr), range }],
      expectedImpact: { lowPct: 8, highPct: 18, confidence: 0.58 },
      qualityMetric: 'cvr',
    });
  }
  if (num(metrics.roas) > 0 && num(metrics.roas) < 2) {
    list.push({
      action: '收缩低效计划预算，聚焦 ROAS 高于均值的高转化素材',
      priority: 'medium',
      evidence: [{ metric: 'roas', value: num(metrics.roas), range }],
      expectedImpact: { lowPct: 15, highPct: 30, confidence: 0.55 },
      qualityMetric: 'roas',
    });
  }
  if (num(metrics.avg_watch_time) > 0 && num(metrics.avg_watch_time) < 12) {
    list.push({
      action: '压缩冗长铺垫，将核心卖点提前并缩短总时长至 30s 内',
      priority: 'medium',
      evidence: [{ metric: 'avg_watch_time', value: num(metrics.avg_watch_time), range }],
      expectedImpact: { lowPct: 12, highPct: 22, confidence: 0.6 },
      qualityMetric: 'completion_rate',
    });
  }
  if (list.length === 0) {
    list.push({
      action: '保持当前素材节奏，按周迭代测试新钩子以稳固当前转化水平',
      priority: 'low',
      evidence: [{ metric: 'roas', value: num(metrics.roas), range }],
      expectedImpact: { lowPct: 2, highPct: 8, confidence: 0.45 },
      qualityMetric: 'roas',
    });
  }
  return list;
}

async function buildLlmSuggestions(
  report: ReportLike,
  authHeader: string,
): Promise<DraftSuggestion[] | null> {
  const prompt = [
    '你是电商带货视频投放优化顾问，基于以下分析报告输出严格 JSON 数组（最多4条）：',
    '[{"action":"可执行行动项","priority":"high|medium|low","evidence":[{"metric":"ctr","value":数字,' +
      '"range":{"from":"YYYY-MM-DD","to":"YYYY-MM-DD"}}],"expectedImpact":{"lowPct":10,"highPct":20,' +
      '"confidence":0.6},"qualityMetric":"completion_rate|ctr|cvr|roas"}]',
    `报告摘要：${report.summary}`,
    `指标：${JSON.stringify(report.metrics)}`,
    `异常：${JSON.stringify(report.anomalies.map(a => a.metric))}`,
    '要求：每条必须至少 1 条证据；效果用区间与置信度表述，禁止绝对化；聚焦带货质量指标。',
  ].join('\n');
  const text = await callGatewayLLM(
    prompt,
    '你是严谨的电商投放优化顾问，只输出 JSON 数组。',
    authHeader,
    { action: 'list_suggestions' },
  );
  const parsed = extractJson<Array<Record<string, unknown>>>(text);
  if (!Array.isArray(parsed) || parsed.length === 0) return null;

  const valid: DraftSuggestion[] = [];
  for (const item of parsed.slice(0, 4)) {
    const evidence = Array.isArray(item.evidence) ? item.evidence as MetricEvidenceLike[] : [];
    const impact = item.expectedImpact as DraftSuggestion['expectedImpact'] | undefined;
    const qualityMetric = String(item.qualityMetric ?? '') as DraftSuggestion['qualityMetric'];
    if (!item.action || evidence.length === 0) continue;
    if (!impact || typeof impact.lowPct !== 'number' || typeof impact.highPct !== 'number') continue;
    if (!['completion_rate', 'ctr', 'cvr', 'roas'].includes(qualityMetric)) continue;
    valid.push({
      action: String(item.action),
      priority: (['high', 'medium', 'low'].includes(String(item.priority))
        ? String(item.priority) : 'medium') as DraftSuggestion['priority'],
      evidence,
      expectedImpact: impact,
      qualityMetric,
    });
  }
  return valid.length > 0 ? valid : null;
}

export async function listSuggestions(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
  authHeader: string,
): Promise<Record<string, unknown>[]> {
  const jobId = String(body.jobId ?? '');
  if (!jobId) throw new RsiError('缺少 jobId', ERROR_CODES.INVALID_RANGE, 400);

  const { job, report } = await loadReportRow(supabase, jobId, userId);
  const { data: existing } = await supabase
    .from('decision_suggestions')
    .select('*')
    .eq('job_id', jobId)
    .eq('user_id', userId)
    .order('created_at');
  if (existing && existing.length > 0) return existing;

  if (!report) {
    if (job.status === 'running' || job.status === 'pending') return [];
    throw new RsiError('分析报告尚未生成，无法产出建议', ERROR_CODES.DATA_QUALITY, 400);
  }

  const reportLike = mapReport(job, report);
  let drafts: DraftSuggestion[] | null = null;
  if (reportLike.sufficientData) {
    drafts = await buildLlmSuggestions(reportLike, authHeader);
  }
  if (!drafts) drafts = buildRuleSuggestions(reportLike);

  const rows = drafts.map(d => ({
    user_id: userId,
    job_id: jobId,
    report_id: report.id,
    action: d.action,
    priority: d.priority,
    evidence: d.evidence,
    expected_impact: d.expectedImpact,
    quality_metric: d.qualityMetric,
    feedback: 'none',
    conflict_group: d.conflictGroup ?? null,
    conflict_note: d.conflictNote ?? null,
  }));
  const { data: inserted, error } = await supabase
    .from('decision_suggestions')
    .insert(rows)
    .select('*');
  if (error) throw new RsiError(error.message, 5000, 500);
  return inserted ?? [];
}

export async function submitSuggestionFeedback(
  supabase: SupabaseClient,
  userId: string,
  body: Record<string, unknown>,
): Promise<null> {
  const suggestionId = String(body.suggestionId ?? '');
  const feedback = String(body.feedback ?? '');
  if (!suggestionId || !['adopted', 'ignored', 'invalid', 'none'].includes(feedback)) {
    throw new RsiError('参数非法：feedback 仅支持 adopted/ignored/invalid/none', ERROR_CODES.INVALID_RANGE, 400);
  }

  const { data: suggestion } = await supabase
    .from('decision_suggestions')
    .select('*')
    .eq('id', suggestionId)
    .eq('user_id', userId)
    .maybeSingle();
  if (!suggestion) throw new RsiError('建议不存在或无权访问', 4040, 404);

  const { error } = await supabase
    .from('decision_suggestions')
    .update({ feedback })
    .eq('id', suggestionId)
    .eq('user_id', userId);
  if (error) throw new RsiError(error.message, 5000, 500);

  const evidence = feedbackToEvidence(feedback as FeedbackInput);
  if (evidence) {
    await supabase.from('preference_evidence').insert({
      user_id: userId,
      kind: evidence.kind,
      polarity: evidence.polarity,
      source_task_id: suggestion.job_id ? String(suggestion.job_id) : null,
      source_suggestion_id: suggestionId,
      payload: {
        qualityMetric: suggestion.quality_metric,
        action: suggestion.action,
        feedback,
      },
    });

    // 同类建议被多次忽略时记录抑制偏好，降低后续推送频率
    if (evidence.polarity === 'negative') {
      const { data: negatives } = await supabase
        .from('preference_evidence')
        .select('payload')
        .eq('user_id', userId)
        .eq('polarity', 'negative')
        .order('occurred_at', { ascending: false })
        .limit(20);
      const sameKind = (negatives ?? []).filter(
        n => (n.payload as Record<string, unknown>)?.qualityMetric === suggestion.quality_metric,
      ).length;
      if (sameKind >= 3) {
        await supabase.from('preference_evidence').insert({
          user_id: userId,
          kind: 'abandon',
          polarity: 'negative',
          source_task_id: suggestion.job_id ? String(suggestion.job_id) : null,
          payload: { qualityMetric: suggestion.quality_metric, suppress: true, reason: '同类建议多次被忽略' },
        });
      }
    }
  }
  return null;
}