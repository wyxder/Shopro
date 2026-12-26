/**
 * 智能决策建议卡片：展示证据 / 预期影响区间与置信度 / 采纳反馈
 * 视觉风格复用现有 TrafficSuggestion 卡片
 */
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { AlertTriangle, Ban, Check, TrendingUp, X } from 'lucide-react';
import type { DecisionSuggestion, SuggestionFeedback } from '@/types/rsi';

const PRIORITY_CONFIG = {
  high: { label: '高优先级', className: 'border-destructive/40 bg-destructive/5' },
  medium: { label: '中优先级', className: 'border-warning/40 bg-warning/5' },
  low: { label: '低优先级', className: 'border-info/40 bg-info/5' },
} as const;

const METRIC_LABELS: Record<string, string> = {
  impressions: '曝光量',
  clicks: '点击量',
  conversions: '转化量',
  spend: '消耗',
  revenue: '营收',
  play_count: '播放量',
  avg_watch_time: '平均观看时长',
  ctr: 'CTR',
  cvr: 'CVR',
  roas: 'ROAS',
  completion_rate: '完播率',
};

const QUALITY_METRIC_LABELS: Record<string, string> = {
  completion_rate: '完播率导向',
  ctr: '点击率导向',
  cvr: '转化率导向',
  roas: 'ROAS 导向',
};

interface DecisionSuggestionCardProps {
  suggestion: DecisionSuggestion;
  onFeedback?: (id: string, feedback: SuggestionFeedback) => Promise<void> | void;
  feedbackBusy?: boolean;
}

export default function DecisionSuggestionCard({
  suggestion,
  onFeedback,
  feedbackBusy = false,
}: DecisionSuggestionCardProps) {
  const cfg = PRIORITY_CONFIG[suggestion.priority] ?? PRIORITY_CONFIG.medium;
  const impact = suggestion.expectedImpact;

  return (
    <div className={cn('rounded-xl border p-4 space-y-3', cfg.className)}>
      <div className="flex items-start gap-2.5">
        <TrendingUp className="w-4 h-4 mt-0.5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Badge variant="outline" className="text-[10px]">{cfg.label}</Badge>
            <Badge variant="outline" className="text-[10px]">
              {QUALITY_METRIC_LABELS[suggestion.qualityMetric] ?? suggestion.qualityMetric}
            </Badge>
            {suggestion.conflictGroup && (
              <Badge variant="outline" className="text-[10px] text-warning border-warning/40 gap-0.5">
                <AlertTriangle className="w-2.5 h-2.5" />存在冲突
              </Badge>
            )}
            {suggestion.feedback !== 'none' && (
              <Badge variant="outline" className="text-[10px] text-muted-foreground">
                {suggestion.feedback === 'adopted' ? '已采纳' : suggestion.feedback === 'ignored' ? '已忽略' : '已标记无效'}
              </Badge>
            )}
          </div>
          <p className="text-sm font-semibold mt-1.5 text-balance">{suggestion.action}</p>
          {suggestion.conflictNote && (
            <p className="text-xs text-warning mt-1 text-pretty">{suggestion.conflictNote}</p>
          )}
        </div>
      </div>

      {/* 证据引用 */}
      <div className="space-y-1">
        {suggestion.evidence.map((e, idx) => (
          <div key={`${e.metric}-${idx}`} className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
            <span className="font-medium text-foreground">{METRIC_LABELS[e.metric] ?? e.metric}</span>
            <span className="tabular-nums">{e.value}</span>
            {typeof e.changePct === 'number' && (
              <span className={cn('tabular-nums font-medium', e.changePct >= 0 ? 'text-success' : 'text-destructive')}>
                {e.changePct >= 0 ? '+' : ''}{e.changePct}%
              </span>
            )}
            <span className="text-[10px] opacity-70">{e.range.from} ~ {e.range.to}</span>
          </div>
        ))}
      </div>

      {/* 预期影响区间与置信度 */}
      <div className="flex items-center gap-2 text-xs flex-wrap">
        <span className="text-muted-foreground">预期影响</span>
        <span className="font-semibold text-success tabular-nums">
          +{impact.lowPct}% ~ +{impact.highPct}%
        </span>
        <span className="text-muted-foreground">置信度 {Math.round(impact.confidence * 100)}%</span>
      </div>

      {/* 反馈按钮 */}
      {suggestion.feedback === 'none' && onFeedback && (
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1 border-success/40 text-success hover:bg-success/10"
            disabled={feedbackBusy}
            onClick={() => onFeedback(suggestion.id, 'adopted')}
          >
            <Check className="w-3 h-3" />采纳
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1 text-muted-foreground"
            disabled={feedbackBusy}
            onClick={() => onFeedback(suggestion.id, 'ignored')}
          >
            <X className="w-3 h-3" />忽略
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1 text-muted-foreground"
            disabled={feedbackBusy}
            onClick={() => onFeedback(suggestion.id, 'invalid')}
          >
            <Ban className="w-3 h-3" />标记无效
          </Button>
        </div>
      )}
    </div>
  );
}