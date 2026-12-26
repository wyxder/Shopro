/**
 * 多平台分析页「智能数据分析」面板
 * 触发视频数据智能分析并展示 KPI / 趋势异常 / 数据质量标记 / 决策建议
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Info, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  analyzeVideoData, getAnalysisReport, listSuggestions, submitSuggestionFeedback,
} from '@/api/rsi';
import type { AnalysisReport, DecisionSuggestion, Platform, SuggestionFeedback } from '@/types/rsi';
import { getAnalysisReportSample, getDecisionSuggestionsSample } from '@/lib/sample-data/analysisSample';
import DecisionSuggestionCard from './DecisionSuggestionCard';
import SampleBadge from './SampleBadge';

const PLATFORM_LABELS: Record<string, string> = {
  douyin: '抖音', tiktok: 'TikTok', xiaohongshu: '小红书', kuaishou: '快手', bilibili: 'B站',
};

interface SmartAnalysisPanelProps {
  platformAuths: Record<string, 'pending' | 'authorized'>;
  range: string;
  projectId?: string | null;
  /** 示例数据模式：跳过授权校验，直接展示示例报告与建议（本地演示） */
  sampleMode?: boolean;
  onOpenAuth?: () => void;
}

export default function SmartAnalysisPanel({
  platformAuths,
  range,
  projectId,
  sampleMode = false,
  onOpenAuth,
}: SmartAnalysisPanelProps) {
  const [report, setReport] = useState<AnalysisReport | null>(null);
  const [suggestions, setSuggestions] = useState<DecisionSuggestion[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [feedbackBusy, setFeedbackBusy] = useState(false);

  const authorizedPlatforms = useMemo(
    () => Object.entries(platformAuths)
      .filter(([, status]) => status === 'authorized')
      .map(([key]) => key as Platform),
    [platformAuths],
  );

  const windowDates = useMemo(() => {
    const days = range === '7d' ? 7 : range === '14d' ? 14 : 30;
    const to = new Date();
    const from = new Date(Date.now() - days * 86400000);
    return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
  }, [range]);

  // 示例模式：进入面板即展示示例报告与建议（无需手动触发、无需授权，5.8-6）
  useEffect(() => {
    if (!sampleMode) return;
    setReport(getAnalysisReportSample(windowDates.from, windowDates.to));
    setSuggestions(getDecisionSuggestionsSample());
  }, [sampleMode, windowDates]);

  const handleAnalyze = useCallback(async () => {
    // 示例模式：无需真实授权，直接注入示例报告与决策建议
    if (sampleMode) {
      setAnalyzing(true);
      setReport(getAnalysisReportSample(windowDates.from, windowDates.to));
      setSuggestions(getDecisionSuggestionsSample());
      setAnalyzing(false);
      return;
    }
    if (authorizedPlatforms.length === 0) {
      toast.error('请先完成至少一个平台的账号授权');
      onOpenAuth?.();
      return;
    }
    setAnalyzing(true);
    setReport(null);
    setSuggestions([]);
    try {
      const analyzeRes = await analyzeVideoData({
        platforms: authorizedPlatforms,
        dateFrom: windowDates.from,
        dateTo: windowDates.to,
        projectId: projectId ?? undefined,
      });
      if (!analyzeRes.success || !analyzeRes.data) {
        toast.error(analyzeRes.error?.message ?? '智能分析失败');
        return;
      }
      const { job } = analyzeRes.data;
      const reportRes = await getAnalysisReport(job.id);
      if (!reportRes.success || !reportRes.data) {
        toast.error(reportRes.error?.message ?? '获取分析报告失败');
        return;
      }
      setReport(reportRes.data);
      const sugRes = await listSuggestions(job.id);
      if (sugRes.success && sugRes.data) setSuggestions(sugRes.data);
    } finally {
      setAnalyzing(false);
    }
  }, [sampleMode, authorizedPlatforms, windowDates, projectId, onOpenAuth]);

  const handleFeedback = useCallback(async (id: string, feedback: SuggestionFeedback) => {
    // 示例模式：反馈在本地演示数据上即时生效
    if (sampleMode) {
      setSuggestions(prev => prev.map(s => (s.id === id ? { ...s, feedback } : s)));
      toast.success(feedback === 'adopted' ? '已采纳，将作为偏好证据用于个性化学习' : '已记录反馈');
      return;
    }
    setFeedbackBusy(true);
    try {
      const res = await submitSuggestionFeedback(id, feedback);
      if (!res.success) {
        toast.error(res.error?.message ?? '反馈提交失败');
        return;
      }
      setSuggestions(prev => prev.map(s => (s.id === id ? { ...s, feedback } : s)));
      toast.success(feedback === 'adopted' ? '已采纳，将作为偏好证据用于个性化学习' : '已记录反馈');
    } finally {
      setFeedbackBusy(false);
    }
  }, [sampleMode]);

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-primary shrink-0" />
            <CardTitle className="text-sm">智能数据分析</CardTitle>
            <Badge variant="outline" className="text-[10px] shrink-0">AI 诊断</Badge>
            {sampleMode && <SampleBadge />}
          </div>
          <Button
            size="sm"
            className="h-8 text-xs gap-1.5 shrink-0"
            onClick={handleAnalyze}
            disabled={analyzing}
          >
            {analyzing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {analyzing ? '分析中…' : '开始智能分析'}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {authorizedPlatforms.length === 0 && !sampleMode && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>暂未连接任何渠道数据流，请先完成至少一个平台的账号授权后再进行智能分析。</span>
            {onOpenAuth && (
              <button className="font-semibold underline ml-auto" onClick={onOpenAuth}>去授权</button>
            )}
          </div>
        )}

        {!report && (authorizedPlatforms.length > 0 || sampleMode) && (
          <p className="text-xs text-muted-foreground">
            {sampleMode
              ? '示例数据 · 演示，点击「开始智能分析」查看示例诊断与建议'
              : `已授权渠道：${authorizedPlatforms.map(p => PLATFORM_LABELS[p] ?? p).join('、')}`
            } · 统计窗口 {windowDates.from} ~ {windowDates.to}
          </p>
        )}

        {report && (
          <>
            {/* 数据质量与时效标记 */}
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <Badge
                variant="outline"
                className={cn(
                  'text-[10px]',
                  report.sufficientData
                    ? 'text-success border-success/40'
                    : 'text-warning border-warning/40',
                )}
              >
                {report.sufficientData ? '数据充足' : '数据不足，仅供参考'}
              </Badge>
              {report.dataQuality.incomplete && report.dataQuality.missingPlatforms.length > 0 && (
                <Badge variant="outline" className="text-[10px] text-destructive border-destructive/40">
                  部分渠道缺失：{report.dataQuality.missingPlatforms.map(p => PLATFORM_LABELS[p] ?? p).join('、')}
                </Badge>
              )}
              <span className="text-muted-foreground">
                统计区间 {report.statistics.from} ~ {report.statistics.to} · 刷新于 {new Date(report.statistics.refreshedAt).toLocaleString()}
              </span>
            </div>

            {/* 诊断结论 */}
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
              <div className="flex items-center gap-1.5 mb-1">
                <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                <span className="text-xs font-semibold text-primary">结构化诊断结论</span>
              </div>
              <p className="text-sm leading-relaxed text-pretty">{report.summary || '暂无诊断结论'}</p>
            </div>

            {/* 核心指标 */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {[
                { label: '曝光量', value: report.metrics?.impressions },
                { label: '点击量', value: report.metrics?.clicks },
                { label: '转化量', value: report.metrics?.conversions },
                { label: 'ROAS', value: report.metrics?.roas },
              ].map(item => (
                <div key={item.label} className="rounded-lg border border-border/60 p-2.5">
                  <p className="text-[10px] text-muted-foreground">{item.label}</p>
                  <p className="text-sm font-bold tabular-nums">
                    {typeof item.value === 'number' ? item.value.toLocaleString() : '—'}
                  </p>
                </div>
              ))}
            </div>

            {/* 趋势异常 */}
            {report.anomalies.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-warning" />
                  识别到 {report.anomalies.length} 项环比异常
                </p>
                {report.anomalies.map((a, idx) => (
                  <div key={`${a.metric.metric}-${idx}`} className="rounded-lg bg-muted/30 border border-border/40 p-2 text-xs flex items-start gap-2">
                    <span className="font-medium shrink-0">{a.metric.metric}</span>
                    <span className={cn('tabular-nums shrink-0', (a.metric.changePct ?? 0) >= 0 ? 'text-success' : 'text-destructive')}>
                      {(a.metric.changePct ?? 0) >= 0 ? '+' : ''}{a.metric.changePct}%
                    </span>
                    <span className="text-muted-foreground text-pretty">{a.reasonHint}</span>
                  </div>
                ))}
              </div>
            )}

            {report.dataQuality.note && (
              <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                <Info className="w-3 h-3 shrink-0" />{report.dataQuality.note}
              </p>
            )}
          </>
        )}

        {/* 决策建议 */}
        {suggestions.length > 0 && (
          <div className="space-y-2 pt-1">
            <p className="text-xs font-semibold flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-primary" />针对性决策建议
            </p>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
              {suggestions.map(s => (
                <DecisionSuggestionCard
                  key={s.id}
                  suggestion={s}
                  onFeedback={handleFeedback}
                  feedbackBusy={feedbackBusy}
                />
              ))}
            </div>
          </div>
        )}

        {report && suggestions.length === 0 && !analyzing && (
          <p className="text-xs text-muted-foreground">暂未产出决策建议，可稍后重试或延长统计周期。</p>
        )}
      </CardContent>
    </Card>
  );
}