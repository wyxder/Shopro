/**
 * 智能数据分析面板示例构造器（纯函数、无副作用、不出网）
 * 用于无真实授权/无真实投放数据时完整演示智能分析各功能模块
 */
import type { AnalysisAnomaly, AnalysisReport, DecisionSuggestion, MetricEvidence } from '@/types/rsi';

function ev(
  metric: MetricEvidence['metric'],
  value: number,
  baseline: number,
  changePct: number,
  range: { from: string; to: string },
  platform?: MetricEvidence['platform'],
): MetricEvidence {
  return { metric, value, baseline, changePct, range, platform };
}

export function getAnalysisReportSample(from: string, to: string): AnalysisReport {
  const range = { from, to };
  const anomalies: AnalysisAnomaly[] = [
    {
      metric: ev('ctr', 4.2, 5.16, -18.6, range, 'douyin'),
      reasonHint: '抖音素材前 3 秒以品牌 Logo 开场，完播率同步走低，疑为开场吸引力不足',
    },
    {
      metric: ev('cvr', 4.1, 3.35, 22.4, range, 'tiktok'),
      reasonHint: 'TikTok 新增「痛点提问 + 效果对比」脚本结构，转化率显著提升',
    },
    {
      metric: ev('roas', 3.42, 2.86, 19.6, range),
      reasonHint: '整体回报率提升主要来自 TikTok 与小红书的营收增长',
    },
  ];

  return {
    jobId: 'sample_job_demo_001',
    status: 'success',
    statistics: { from, to, refreshedAt: new Date().toISOString() },
    dataQuality: {
      incomplete: false,
      missingPlatforms: [],
      note: '示例数据 · 演示（不参与真实统计、审计与写回）',
    },
    summary:
      '近 14 天五个平台整体 ROAS 3.42x，高于目标 2.8x；抖音 CTR 环比下降 18.6%，主要由素材开场吸引力不足导致；' +
      'TikTok 转化率环比提升 22.4%，其「痛点提问 + 效果对比」脚本结构值得复用到其他平台；' +
      '小红书客单价稳定，建议加大预算倾斜。',
    anomalies,
    sufficientData: true,
    metrics: {
      impressions: 1286000,
      clicks: 78000,
      conversions: 2600,
      spend: 86000,
      revenue: 294000,
      play_count: 1245000,
      avg_watch_time: 24.6,
      ctr: 6.07,
      cvr: 3.33,
      roas: 3.42,
    },
  };
}

export function getDecisionSuggestionsSample(): DecisionSuggestion[] {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  const range = { from, to };
  return [
    {
      id: 'sample_sug_001',
      jobId: 'sample_job_demo_001',
      action: '重写抖音素材前 3 秒开场：用「痛点提问 + 效果对比」替代品牌 Logo 展示，提升完播与点击',
      priority: 'high',
      evidence: [ev('ctr', 4.2, 5.16, -18.6, range, 'douyin')],
      expectedImpact: { lowPct: 8, highPct: 15, confidence: 0.75 },
      qualityMetric: 'ctr',
      feedback: 'none',
      conflictGroup: null,
      conflictNote: null,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'sample_sug_002',
      jobId: 'sample_job_demo_001',
      action: '将 TikTok 高转化脚本结构（痛点提问 + 效果对比 + 限时福利）复用到小红书与快手',
      priority: 'medium',
      evidence: [ev('cvr', 4.1, 3.35, 22.4, range, 'tiktok')],
      expectedImpact: { lowPct: 5, highPct: 12, confidence: 0.68 },
      qualityMetric: 'cvr',
      feedback: 'none',
      conflictGroup: null,
      conflictNote: null,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'sample_sug_003',
      jobId: 'sample_job_demo_001',
      action: '把小红书预算占比从 15% 提升至 25%，同时压缩抖音低效素材组预算',
      priority: 'medium',
      evidence: [ev('roas', 4.1, 3.2, 28.1, range, 'xiaohongshu')],
      expectedImpact: { lowPct: 3, highPct: 9, confidence: 0.62 },
      qualityMetric: 'roas',
      feedback: 'none',
      conflictGroup: 'budget',
      conflictNote: '与「维持抖音预算以稳定基本盘」的建议存在预算分配冲突，建议优先保障高 ROAS 渠道',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'sample_sug_004',
      jobId: 'sample_job_demo_001',
      action: '维持抖音预算以稳定基本盘，通过素材优化而非缩减预算改善效率',
      priority: 'low',
      evidence: [ev('roas', 3.02, 3.1, -2.6, range, 'douyin')],
      expectedImpact: { lowPct: 2, highPct: 6, confidence: 0.55 },
      qualityMetric: 'roas',
      feedback: 'none',
      conflictGroup: 'budget',
      conflictNote: '与「将预算向小红书倾斜」的建议存在冲突，二者仅可择一执行',
      createdAt: new Date().toISOString(),
    },
  ];
}