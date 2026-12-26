/**
 * RSI 自进化主页面
 * 分区：闭环总览 / L1 策略 / L2 品味 / L3 技能
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Activity, ArrowRight, BadgeCheck, Brain, CheckCircle2, CircleDashed, FlaskConical,
  Lightbulb, Loader2, RefreshCw, RotateCcw, ShieldCheck, Sparkles, Trash2, TrendingUp, Workflow,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import {
  approvePolicy, approveWriteback, clearMyPreferences, confirmPolicy, createCycle, createProposal,
  distillSkills, getRewardModel, inferPolicies, listAdapters, listCycles, listEvidence, listPolicies,
  listSkills, offlineSkill, rollbackPolicy, rollbackSkill, rollbackWriteback, runAttribution,
  startShadowRegression, submitPolicyForApproval, toggleAdapter, verifySkill,
} from '@/api/rsi';
import type {
  CycleTrigger, OptimizationProposal, PersonalizationAdapter, PreferenceEvidence, RewardModel,
  RsiCycle, ShadowRegression, Skill, UserPolicy,
} from '@/types/rsi';
import type { DataSource } from '@/lib/sample-data';
import { resolveDataSource, resolveNode } from '@/lib/sample-data';
import { useSampleAware } from '@/lib/sample-data/useSampleAware';
import {
  getRsiAdaptersSample, getRsiCyclesSample, getRsiEvidenceSample, getRsiPoliciesSample,
  getRsiRewardModelSample, getRsiSkillsSample,
} from '@/lib/sample-data/rsiSample';
import SampleBadge from '@/components/rsi/SampleBadge';

// ─── 公共小件 ────────────────────────────────────────────────────────────────
type CycleWithDetails = RsiCycle & {
  proposals?: OptimizationProposal[];
  latestProposal?: OptimizationProposal | null;
  latestRegression?: ShadowRegression | null;
};

const CYCLE_STATUS_LABELS: Record<string, string> = {
  pending_attribution: '待归因',
  attributed: '归因完成',
  proposal_ready: '提案就绪',
  regressing: '回归中',
  regression_passed: '回归通过',
  regression_failed: '回归失败',
  awaiting_approval: '待审批',
  written_back: '已写回',
  rolled_back: '已回滚',
  blocked: '已阻断',
  manual: '待人工',
  archived: '已归档',
};

const POLICY_STATUS_LABELS: Record<string, string> = {
  candidate: '候选（未生效）',
  confirmed: '已确认',
  pending_approval: '待审批',
  active: '已生效',
  rolled_back: '已回滚',
};

const SKILL_STATE_LABELS: Record<string, string> = {
  pending_verified: '待验证',
  verified: '已验证',
  offline: '已下线',
};

const STAGE_ORDER = ['attribution', 'proposal', 'regression', 'writeback'] as const;
const STAGE_LABELS: Record<string, string> = {
  attribution: '失败归因',
  proposal: '优化提案',
  regression: '影子回归',
  writeback: '验收写回',
};

function StatusBadge({ status }: { status: string }) {
  const color = status === 'active' || status === 'written_back' || status === 'verified' || status === 'success'
    ? 'text-success border-success/40'
    : status === 'candidate' || status === 'pending_approval' || status === 'pending_verified'
      ? 'text-warning border-warning/40'
      : status === 'rolled_back' || status === 'regression_failed' || status === 'blocked' || status === 'manual'
        ? 'text-destructive border-destructive/40'
        : 'text-muted-foreground border-border';
  return <Badge variant="outline" className={cn('text-[10px]', color)}>{status}</Badge>;
}

function SectionEmpty({ text }: { text: string }) {
  return <p className="text-xs text-muted-foreground py-6 text-center">{text}</p>;
}

/** 示例演示用的最近 N 天区间 */
function sampleRange(days: number) {
  return {
    from: new Date(Date.now() - days * 86400000).toISOString().slice(0, 10),
    to: new Date().toISOString().slice(0, 10),
  };
}

// ─── 闭环总览 ────────────────────────────────────────────────────────────────
function CycleOverviewTab() {
  const { user } = useAuth();
  const [cycles, setCycles] = useState<CycleWithDetails[]>([]);
  const [source, setSource] = useState<DataSource>('real');
  const { isSample } = useSampleAware(source);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [targetRef, setTargetRef] = useState('');
  const [trigger, setTrigger] = useState<CycleTrigger>('metric_below_target');
  const [proposalDraft, setProposalDraft] = useState<Record<string, { metric: string; baseline: string; threshold: string }>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (!user) {
        setCycles(getRsiCyclesSample());
        setSource('sample');
        return;
      }
      const res = await listCycles();
      const { data, source: src } = resolveDataSource<CycleWithDetails>(
        res.success && res.data ? (res.data as CycleWithDetails[]) : null,
        getRsiCyclesSample(),
      );
      setCycles(data);
      setSource(src);
    } catch {
      toast.error('示例数据加载失败，请重试');
      setCycles([]);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => { load(); }, [load]);

  const runAction = async (
    fn: () => Promise<{ success: boolean; error: Error | null }>,
    successText: string,
    localFallback?: () => void,
  ) => {
    // 示例态：按钮保持可操作，操作在本地演示数据上演进（不写回、不出网）
    if (isSample) {
      localFallback?.();
      toast.success(successText);
      return true;
    }
    setBusy(true);
    try {
      const res = await fn();
      if (!res.success) {
        toast.error(res.error?.message ?? '操作失败');
        return false;
      }
      toast.success(successText);
      await load();
      return true;
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    if (!targetRef.trim()) { toast.error('请输入待优化的项目/策略标识'); return; }
    const ok = await runAction(
      () => createCycle({ trigger, targetRef: targetRef.trim() }),
      '闭环已创建',
      () => {
        const now = new Date().toISOString();
        setCycles(prev => [{
          id: `sample_cycle_${Date.now()}`,
          targetRef: targetRef.trim(),
          trigger,
          stage: 'attribution',
          status: 'pending_attribution',
          cycleVersion: 1,
          attribution: null,
          note: '示例闭环：等待失败归因',
          createdAt: now,
          updatedAt: now,
          proposals: [],
          latestProposal: null,
          latestRegression: null,
        }, ...prev]);
      },
    );
    if (ok) setTargetRef('');
  };

  const draftOf = (cycleId: string) => proposalDraft[cycleId] ?? { metric: 'roas', baseline: 'last_7d', threshold: '0.05' };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Workflow className="w-4 h-4 text-primary" />新建自进化闭环
            {isSample && <SampleBadge />}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col md:flex-row gap-2">
          <Input
            value={targetRef}
            onChange={e => setTargetRef(e.target.value)}
            placeholder="待优化对象标识（如视频项目 ID、policy:<id>、skill:<id>）"
            className="h-9 flex-1"
          />
          <Select value={trigger} onValueChange={v => setTrigger(v as CycleTrigger)}>
            <SelectTrigger className="h-9 w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="metric_below_target">指标低于目标阈值</SelectItem>
              <SelectItem value="user_flagged">用户标记表现不佳</SelectItem>
              <SelectItem value="manual">手动发起</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" className="h-9 gap-1" onClick={handleCreate} disabled={busy}>
            <Sparkles className="w-3.5 h-3.5" />创建闭环
          </Button>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center justify-center py-10 text-sm text-muted-foreground gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />加载中…
        </div>
      ) : cycles.length === 0 ? (
        <Card><CardContent className="py-8"><SectionEmpty text="暂无自进化闭环，先创建一个闭环开始评测驱动优化" /></CardContent></Card>
      ) : (
        <div className="space-y-3">
          {cycles.map(cycle => {
            const draft = draftOf(cycle.id);
            const stageIndex = STAGE_ORDER.indexOf(cycle.stage as typeof STAGE_ORDER[number]);
            return (
              <Card key={cycle.id}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold truncate">{cycle.targetRef}</span>
                        <StatusBadge status={cycle.status} />
                        <Badge variant="outline" className="text-[10px]">v{cycle.cycleVersion}</Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1">
                        触发方式：{cycle.trigger} · 创建于 {cycle.createdAt ? new Date(cycle.createdAt).toLocaleString() : '—'}
                      </p>
                    </div>
                    <span className="text-[10px] text-muted-foreground shrink-0">{CYCLE_STATUS_LABELS[cycle.status] ?? cycle.status}</span>
                  </div>

                  {/* 四阶段进度 */}
                  <div className="flex items-center gap-1 flex-wrap">
                    {STAGE_ORDER.map((stage, idx) => (
                      <div key={stage} className="flex items-center gap-1">
                        <div className={cn(
                          'flex items-center gap-1 px-2 py-1 rounded-full text-[10px] border',
                          idx <= stageIndex
                            ? 'bg-primary/10 text-primary border-primary/30'
                            : 'bg-muted/30 text-muted-foreground border-border/50',
                        )}>
                          {idx < stageIndex ? <CheckCircle2 className="w-2.5 h-2.5" /> : <CircleDashed className="w-2.5 h-2.5" />}
                          {STAGE_LABELS[stage]}
                        </div>
                        {idx < STAGE_ORDER.length - 1 && <ArrowRight className="w-3 h-3 text-muted-foreground/40" />}
                      </div>
                    ))}
                  </div>

                  {cycle.attribution && (
                    <div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5 text-xs">
                      <span className="font-semibold text-primary">归因结论：</span>
                      {cycle.attribution.conclusion}
                      <span className="text-muted-foreground ml-2">置信度 {Math.round((cycle.attribution.confidence ?? 0) * 100)}%</span>
                    </div>
                  )}

                  {cycle.latestRegression && (
                    <div className={cn(
                      'rounded-lg border p-2.5 text-xs flex items-center gap-2 flex-wrap',
                      cycle.latestRegression.conclusion === 'passed'
                        ? 'border-success/30 bg-success/5 text-success'
                        : 'border-destructive/30 bg-destructive/5 text-destructive',
                    )}>
                      <FlaskConical className="w-3.5 h-3.5" />
                      影子回归：{cycle.latestRegression.conclusion === 'passed' ? '通过' : '未通过'}
                      {cycle.latestRegression.degraded && <Badge variant="outline" className="text-[10px]">degraded 离线回放</Badge>}
                      <span className="text-[10px] text-muted-foreground">
                        {cycle.latestRegression.sampleRange.from} ~ {cycle.latestRegression.sampleRange.to}
                      </span>
                    </div>
                  )}

                  {/* 阶段操作 */}
                  <div className="flex items-center gap-2 flex-wrap">
                    {cycle.status === 'pending_attribution' && (
                      <Button size="sm" className="h-7 text-xs gap-1" disabled={busy}
                        onClick={() => runAction(() => runAttribution(cycle.id), '失败归因已完成', () => {
                          setCycles(prev => prev.map(c => c.id === cycle.id ? {
                            ...c,
                            status: 'attributed',
                            stage: 'proposal',
                            attribution: {
                              conclusion: '示例归因：素材前 3 秒平均停留 1.2s（基线 2.4s），开场吸引力不足导致完播与点击走低',
                              evidence: [{
                                metric: 'avg_watch_time',
                                value: 1.2,
                                baseline: 2.4,
                                changePct: -50,
                                range: sampleRange(14),
                              }],
                              confidence: 0.84,
                              requiresManual: false,
                            },
                            updatedAt: new Date().toISOString(),
                          } : c));
                        })}>
                        <Activity className="w-3 h-3" />执行失败归因
                      </Button>
                    )}
                    {cycle.status === 'attributed' && (
                      <div className="flex items-center gap-2 flex-wrap w-full">
                        <Select
                          value={draft.metric}
                          onValueChange={v => setProposalDraft(prev => ({ ...prev, [cycle.id]: { ...draft, metric: v } }))}
                        >
                          <SelectTrigger className="h-7 w-36 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="roas">ROAS</SelectItem>
                            <SelectItem value="ctr">CTR</SelectItem>
                            <SelectItem value="cvr">CVR</SelectItem>
                            <SelectItem value="completion_rate">完播率</SelectItem>
                          </SelectContent>
                        </Select>
                        <Input
                          value={draft.baseline}
                          onChange={e => setProposalDraft(prev => ({ ...prev, [cycle.id]: { ...draft, baseline: e.target.value } }))}
                          placeholder="对照基线 baseline_ref"
                          className="h-7 w-40 text-xs"
                        />
                        <Input
                          value={draft.threshold}
                          onChange={e => setProposalDraft(prev => ({ ...prev, [cycle.id]: { ...draft, threshold: e.target.value } }))}
                          placeholder="通过阈值"
                          className="h-7 w-24 text-xs"
                        />
                        <Button size="sm" className="h-7 text-xs gap-1" disabled={busy}
                          onClick={() => runAction(() => createProposal({
                            cycleId: cycle.id,
                            evalMetric: draft.metric,
                            baselineRef: draft.baseline,
                            passThreshold: Number(draft.threshold),
                          }), '优化提案已创建', () => {
                            const proposal: OptimizationProposal = {
                              id: `sample_proposal_${Date.now()}`,
                              cycleId: cycle.id,
                              proposalVersion: (cycle.latestProposal?.proposalVersion ?? 0) + 1,
                              targetRef: cycle.targetRef,
                              evalMetric: draft.metric,
                              baselineRef: draft.baseline,
                              passThreshold: Number(draft.threshold) || 0.05,
                              status: 'awaiting_regression',
                              description: '基于归因结论生成优化提案（示例演示）',
                              createdAt: new Date().toISOString(),
                            };
                            setCycles(prev => prev.map(c => c.id === cycle.id ? {
                              ...c,
                              status: 'proposal_ready',
                              stage: 'regression',
                              proposals: [...(c.proposals ?? []), proposal],
                              latestProposal: proposal,
                              updatedAt: new Date().toISOString(),
                            } : c));
                          })}>
                          <Lightbulb className="w-3 h-3" />创建提案
                        </Button>
                      </div>
                    )}
                    {cycle.status === 'proposal_ready' && cycle.latestProposal && (
                      <Button size="sm" className="h-7 text-xs gap-1" disabled={busy}
                        onClick={() => runAction(() => startShadowRegression(cycle.latestProposal!.id), '影子回归已完成', () => {
                          setCycles(prev => prev.map(c => {
                            if (c.id !== cycle.id || !c.latestProposal) return c;
                            const now = new Date().toISOString();
                            const regression: ShadowRegression = {
                              id: `sample_regression_${Date.now()}`,
                              proposalId: c.latestProposal.id,
                              baselineRef: c.latestProposal.baselineRef,
                              sampleRange: sampleRange(14),
                              result: [{
                                metric: c.latestProposal.evalMetric,
                                candidate: 0.312,
                                baseline: 0.264,
                                significant: true,
                              }],
                              conclusion: 'passed',
                              degraded: false,
                              createdAt: now,
                              finishedAt: now,
                            };
                            return {
                              ...c,
                              status: 'awaiting_approval',
                              stage: 'writeback',
                              latestProposal: { ...c.latestProposal, status: 'passed' },
                              latestRegression: regression,
                              updatedAt: now,
                            };
                          }));
                        })}>
                        <FlaskConical className="w-3 h-3" />启动影子回归
                      </Button>
                    )}
                    {cycle.status === 'awaiting_approval' && (
                      <Button size="sm" className="h-7 text-xs gap-1" disabled={busy}
                        onClick={() => runAction(() => approveWriteback(cycle.id), '验收写回完成', () => {
                          setCycles(prev => prev.map(c => c.id === cycle.id ? {
                            ...c,
                            status: 'written_back',
                            stage: 'writeback',
                            cycleVersion: c.cycleVersion + 1,
                            latestProposal: c.latestProposal ? { ...c.latestProposal, status: 'written_back' } : null,
                            updatedAt: new Date().toISOString(),
                          } : c));
                        })}>
                        <BadgeCheck className="w-3 h-3" />审批通过并写回
                      </Button>
                    )}
                    {cycle.status === 'written_back' && (
                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={busy}
                        onClick={() => runAction(() => rollbackWriteback(cycle.id, Math.max(1, cycle.cycleVersion - 1)), '已回滚到历史版本', () => {
                          setCycles(prev => prev.map(c => c.id === cycle.id ? {
                            ...c,
                            status: 'rolled_back',
                            cycleVersion: Math.max(1, c.cycleVersion - 1),
                            updatedAt: new Date().toISOString(),
                          } : c));
                        })}>
                        <RotateCcw className="w-3 h-3" />回滚到上一版本
                      </Button>
                    )}
                    {(cycle.status === 'manual' || cycle.status === 'blocked' || cycle.status === 'regression_failed') && (
                      <span className="text-[11px] text-muted-foreground">
                        {cycle.status === 'manual' ? '需人工介入分析后重新发起' : '本轮未达标，已归档留档，可优化后重新发起'}
                      </span>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── L1 策略 ─────────────────────────────────────────────────────────────────
function PolicyTab() {
  const { user } = useAuth();
  const [policies, setPolicies] = useState<UserPolicy[]>([]);
  const [source, setSource] = useState<DataSource>('real');
  const { isSample } = useSampleAware(source);
  const [keyword, setKeyword] = useState('');
  const [scene, setScene] = useState('');
  const [platform, setPlatform] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (!user) {
        // 示例态：检索条件在本地示例集上生效，保证检索按钮可用
        const kw = keyword.trim().toLowerCase();
        const sc = scene.trim().toLowerCase();
        const pf = platform.trim().toLowerCase();
        const filtered = getRsiPoliciesSample().filter(p => {
          if (kw && !`${p.title}${p.content}`.toLowerCase().includes(kw)) return false;
          if (sc && !(p.scopeScene ?? '').toLowerCase().includes(sc)) return false;
          if (pf && !(p.scopePlatform ?? '').toLowerCase().includes(pf)) return false;
          return true;
        });
        setPolicies(filtered);
        setSource('sample');
        return;
      }
      const res = await listPolicies({
        keyword: keyword.trim() || undefined,
        scene: scene.trim() || undefined,
        platform: platform.trim() || undefined,
      });
      const { data, source: src } = resolveDataSource<UserPolicy>(
        res.success && res.data ? res.data : null,
        getRsiPoliciesSample(),
      );
      setPolicies(data);
      setSource(src);
    } catch {
      toast.error('示例数据加载失败，请重试');
      setPolicies([]);
    } finally {
      setLoading(false);
    }
  }, [user, keyword, scene, platform]);

  useEffect(() => { load(); }, []);

  const runAction = async (
    fn: () => Promise<{ success: boolean; error: Error | null }>,
    text: string,
    localFallback?: () => void,
  ) => {
    // 示例态：按钮保持可操作，操作在本地演示数据上演进（不写回、不出网）
    if (isSample) {
      localFallback?.();
      toast.success(text);
      return;
    }
    setBusy(true);
    try {
      const res = await fn();
      if (!res.success) { toast.error(res.error?.message ?? '操作失败'); return; }
      toast.success(text);
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Brain className="w-4 h-4 text-primary" />用户级策略（L1 · 理解用户偏好）
            {isSample && <SampleBadge />}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-col md:flex-row gap-2">
            <Input value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="关键词检索策略" className="h-9 flex-1" />
            <Input value={scene} onChange={e => setScene(e.target.value)} placeholder="场景过滤" className="h-9 w-36" />
            <Input value={platform} onChange={e => setPlatform(e.target.value)} placeholder="平台过滤" className="h-9 w-36" />
            <Button size="sm" variant="outline" className="h-9 gap-1" onClick={load}>
              <RefreshCw className="w-3.5 h-3.5" />检索
            </Button>
            <Button size="sm" className="h-9 gap-1" disabled={busy}
              onClick={() => runAction(() => inferPolicies(), '已从偏好归纳候选策略', () => {
                setPolicies(prev => prev.some(p => p.id === 'sample_policy_new') ? prev : [{
                  id: 'sample_policy_new',
                  ownerType: 'user',
                  ownerId: 'sample_user',
                  scopeScene: '美妆护肤',
                  scopePlatform: 'douyin',
                  title: '示例候选：前 3 秒痛点提问',
                  content: '基于近期采纳与修改记录归纳：美妆口播前 3 秒使用「你是不是也…」痛点提问，替代品牌开场',
                  status: 'candidate',
                  version: 1,
                  source: 'sample',
                  fallback: false,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                }, ...prev]);
              })}>
              <Sparkles className="w-3.5 h-3.5" />归纳候选
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            候选态不会影响正式生成；确认并经审批后生成版本快照方可生效，支持按版本回滚。
          </p>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center justify-center py-8 text-sm text-muted-foreground gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />加载中…
        </div>
      ) : policies.length === 0 ? (
        <Card><CardContent className="py-8"><SectionEmpty text="暂无用户级策略，点击「归纳候选」从偏好中生成" /></CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {policies.map(policy => (
            <Card key={policy.id}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold">{policy.title}</span>
                  <StatusBadge status={policy.status} />
                  <Badge variant="outline" className="text-[10px]">v{policy.version}</Badge>
                  {policy.fallback && <Badge variant="outline" className="text-[10px]">通用兜底</Badge>}
                </div>
                <p className="text-xs text-muted-foreground text-pretty">{policy.content}</p>
                <p className="text-[10px] text-muted-foreground">
                  状态：{POLICY_STATUS_LABELS[policy.status] ?? policy.status}
                  {policy.scopeScene ? ` · 场景 ${policy.scopeScene}` : ''}
                  {policy.scopePlatform ? ` · 平台 ${policy.scopePlatform}` : ''}
                </p>
                {!policy.fallback && (
                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    {policy.status === 'candidate' && (
                      <Button size="sm" className="h-7 text-xs" disabled={busy}
                        onClick={() => runAction(() => confirmPolicy(policy.id), '策略已确认', () => {
                          setPolicies(prev => prev.map(p => p.id === policy.id ? {
                            ...p, status: 'confirmed', updatedAt: new Date().toISOString(),
                          } : p));
                        })}>确认</Button>
                    )}
                    {policy.status === 'confirmed' && (
                      <Button size="sm" className="h-7 text-xs" disabled={busy}
                        onClick={() => runAction(() => submitPolicyForApproval(policy.id), '已提交审批', () => {
                          setPolicies(prev => prev.map(p => p.id === policy.id ? {
                            ...p, status: 'pending_approval', updatedAt: new Date().toISOString(),
                          } : p));
                        })}>提交审批</Button>
                    )}
                    {policy.status === 'pending_approval' && (
                      <Button size="sm" className="h-7 text-xs" disabled={busy}
                        onClick={() => runAction(() => approvePolicy(policy.id), '审批通过，策略已生效', () => {
                          setPolicies(prev => prev.map(p => p.id === policy.id ? {
                            ...p, status: 'active', version: p.version + 1, updatedAt: new Date().toISOString(),
                          } : p));
                        })}>审批通过</Button>
                    )}
                    {policy.status === 'active' && policy.version > 1 && (
                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={busy}
                        onClick={() => runAction(() => rollbackPolicy(policy.id, policy.version - 1), '已回滚到历史版本', () => {
                          setPolicies(prev => prev.map(p => p.id === policy.id ? {
                            ...p, version: Math.max(1, p.version - 1), updatedAt: new Date().toISOString(),
                          } : p));
                        })}>
                        <RotateCcw className="w-3 h-3" />回滚 v{policy.version - 1}
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── L2 品味 ─────────────────────────────────────────────────────────────────
function PreferenceTab() {
  const { user } = useAuth();
  const [evidence, setEvidence] = useState<PreferenceEvidence[]>([]);
  const [reward, setReward] = useState<RewardModel | null>(null);
  const [adapters, setAdapters] = useState<PersonalizationAdapter[]>([]);
  const [source, setSource] = useState<DataSource>('real');
  const { isSample } = useSampleAware(source);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (!user) {
        setEvidence(getRsiEvidenceSample());
        setReward(getRsiRewardModelSample());
        setAdapters(getRsiAdaptersSample());
        setSource('sample');
        return;
      }
      const [evRes, rmRes, adRes] = await Promise.all([
        listEvidence({}),
        getRewardModel(),
        listAdapters(),
      ]);
      const ev = resolveDataSource<PreferenceEvidence>(
        evRes.success && evRes.data ? evRes.data : null,
        getRsiEvidenceSample(),
      );
      const rm = resolveNode<RewardModel>(
        rmRes.success && rmRes.data ? rmRes.data : null,
        getRsiRewardModelSample(),
      );
      const ad = resolveDataSource<PersonalizationAdapter>(
        adRes.success && adRes.data ? adRes.data : null,
        getRsiAdaptersSample(),
      );
      setEvidence(ev.data);
      setReward(rm.data);
      setAdapters(ad.data);
      setSource(ev.source === 'sample' || rm.source === 'sample' || ad.source === 'sample' ? 'sample' : 'real');
    } catch {
      toast.error('示例数据加载失败，请重试');
      setEvidence([]);
      setReward(null);
      setAdapters([]);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => { load(); }, [load]);

  const handleToggle = async (adapter: PersonalizationAdapter, enabled: boolean) => {
    // 示例态：开关在本地演示数据上生效，不写回、不出网
    if (isSample) {
      setAdapters(prev => prev.map(a => a.id === adapter.id ? { ...a, enabled } : a));
      toast.success(enabled ? '个性化适配已启用' : '个性化适配已停用并可回退');
      return;
    }
    setBusy(true);
    try {
      const res = await toggleAdapter(adapter.id, enabled);
      if (!res.success) { toast.error(res.error?.message ?? '操作失败'); return; }
      toast.success(enabled ? '个性化适配已启用' : '个性化适配已停用并可回退');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    // 示例态：清除本地演示偏好，界面即时反馈
    if (isSample) {
      setEvidence([]);
      setReward(null);
      toast.success('已清除本人偏好数据');
      return;
    }
    setBusy(true);
    try {
      const res = await clearMyPreferences();
      if (!res.success) { toast.error(res.error?.message ?? '清除失败'); return; }
      toast.success('已清除本人偏好数据');
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-primary" />奖励模型（L2 · 理解用户品味）
              {isSample && <SampleBadge />}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {reward ? (
              <>
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="outline" className={cn('text-[10px]', reward.coldStart ? 'text-warning border-warning/40' : 'text-success border-success/40')}>
                    {reward.coldStart ? '冷启动 · 学习中' : '已训练'}
                  </Badge>
                  <span className="text-xs text-muted-foreground">偏好证据 {reward.evidenceCount} 条</span>
                </div>
                {reward.coldStart && (
                  <p className="text-[11px] text-warning">个性化学习中，先采用通用风格；持续采纳/忽略建议会加速学习。</p>
                )}
                <div className="space-y-1">
                  {reward.ranking.slice(0, 5).map(item => (
                    <div key={item.item} className="flex items-center justify-between text-xs">
                      <span className="truncate">{item.item}</span>
                      <span className="tabular-nums text-muted-foreground">{item.score}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : <SectionEmpty text="暂无奖励模型数据" />}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-primary" />个性化适配
              {isSample && <SampleBadge />}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {adapters.length === 0 && <SectionEmpty text="暂无个性化适配器" />}
            {adapters.map(adapter => (
              <div key={adapter.id} className="flex items-center justify-between gap-3 rounded-lg border border-border/60 p-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{adapter.name}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {adapter.scope === 'team' ? '团队级' : '用户级'} · v{adapter.activeVersion}
                    {adapter.fallbackVersion ? ` · 可回退至 v${adapter.fallbackVersion}` : ''}
                  </p>
                </div>
                <Switch
                  checked={adapter.enabled}
                  disabled={busy}
                  onCheckedChange={checked => handleToggle(adapter, checked)}
                />
              </div>
            ))}
            <Button size="sm" variant="outline" className="h-7 text-xs gap-1 text-destructive border-destructive/30" disabled={busy} onClick={handleClear}>
              <Trash2 className="w-3 h-3" />清除我的偏好数据
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            偏好证据（采纳 / 修改 / 重试 / 选择）
            {isSample && <SampleBadge />}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-6 text-sm text-muted-foreground gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />加载中…
            </div>
          ) : evidence.length === 0 ? (
            <SectionEmpty text="暂无偏好证据，采纳或忽略决策建议后会在此沉淀" />
          ) : (
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {evidence.slice(0, 30).map(item => (
                <div key={item.id} className="flex items-center gap-2 text-xs rounded-lg bg-muted/20 border border-border/40 px-2.5 py-1.5 flex-wrap">
                  <Badge variant="outline" className="text-[10px]">{item.kind}</Badge>
                  <Badge variant="outline" className={cn('text-[10px]', item.polarity === 'positive' ? 'text-success border-success/40' : 'text-destructive border-destructive/40')}>
                    {item.polarity === 'positive' ? '正样本' : '负样本'}
                  </Badge>
                  <span className="text-muted-foreground">
                    {String((item.payload as Record<string, unknown> | undefined)?.qualityMetric ?? '')}
                  </span>
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    {new Date(item.occurredAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ─── L3 技能 ─────────────────────────────────────────────────────────────────
function SkillTab() {
  const { user } = useAuth();
  const [skills, setSkills] = useState<Skill[]>([]);
  const [source, setSource] = useState<DataSource>('real');
  const { isSample } = useSampleAware(source);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (!user) {
        setSkills(getRsiSkillsSample());
        setSource('sample');
        return;
      }
      const res = await listSkills('');
      const { data, source: src } = resolveDataSource<Skill>(
        res.success && res.data ? res.data : null,
        getRsiSkillsSample(),
      );
      setSkills(data);
      setSource(src);
    } catch {
      toast.error('示例数据加载失败，请重试');
      setSkills([]);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => { load(); }, [load]);

  const runAction = async (
    fn: () => Promise<{ success: boolean; error: Error | null }>,
    text: string,
    localFallback?: () => void,
  ) => {
    // 示例态：按钮保持可操作，操作在本地演示数据上演进（不写回、不出网）
    if (isSample) {
      localFallback?.();
      toast.success(text);
      return;
    }
    setBusy(true);
    try {
      const res = await fn();
      if (!res.success) { toast.error(res.error?.message ?? '操作失败'); return; }
      toast.success(text);
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Brain className="w-4 h-4 text-primary" />技能库（L3 · 理解用户工作方式）
            {isSample && <SampleBadge />}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-3 flex-wrap">
          <p className="text-[11px] text-muted-foreground">
            从任务轨迹反思提炼技能，经影子验证通过后入库；未验证技能不会影响线上生成。
          </p>
          <Button size="sm" className="h-8 text-xs gap-1" disabled={busy}
            onClick={() => runAction(() => distillSkills([]), '技能提炼完成', () => {
              setSkills(prev => prev.some(s => s.id === 'sample_skill_new') ? prev : [{
                id: 'sample_skill_new',
                name: '示例新技能：痛点提问开场',
                scene: '通用短视频场景',
                steps: ['前 3 秒用痛点提问建立共鸣', '用效果对比画面承接核心卖点', '结尾给出限时福利与行动号召'],
                effect: '待验证',
                verifyState: 'pending_verified',
                version: 1,
                sourceTrajectories: ['task:video_gen_latest'],
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              }, ...prev]);
            })}>
            <Sparkles className="w-3.5 h-3.5" />从最近任务提炼技能
          </Button>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center justify-center py-8 text-sm text-muted-foreground gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />加载中…
        </div>
      ) : skills.length === 0 ? (
        <Card><CardContent className="py-8"><SectionEmpty text="仍在学习你的工作方式，请继续使用后再提炼技能" /></CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {skills.map(skill => (
            <Card key={skill.id}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold">{skill.name}</span>
                  <StatusBadge status={skill.verifyState} />
                  <Badge variant="outline" className="text-[10px]">v{skill.version}</Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  适用场景：{skill.scene} · 状态：{SKILL_STATE_LABELS[skill.verifyState] ?? skill.verifyState}
                </p>
                <ol className="text-xs text-muted-foreground space-y-0.5 list-decimal pl-4">
                  {skill.steps.map((step, idx) => <li key={idx}>{step}</li>)}
                </ol>
                {skill.effect && <p className="text-[11px] text-primary">预期效果：{skill.effect}</p>}
                <div className="flex items-center gap-2 flex-wrap pt-1">
                  {skill.verifyState === 'pending_verified' && (
                    <Button size="sm" className="h-7 text-xs" disabled={busy}
                      onClick={() => runAction(() => verifySkill(skill.id), '技能验证通过', () => {
                        setSkills(prev => prev.map(s => s.id === skill.id ? {
                          ...s, verifyState: 'verified', updatedAt: new Date().toISOString(),
                        } : s));
                      })}>验证入库</Button>
                  )}
                  {skill.verifyState === 'verified' && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy}
                      onClick={() => runAction(() => offlineSkill(skill.id), '技能已下线', () => {
                        setSkills(prev => prev.map(s => s.id === skill.id ? {
                          ...s, verifyState: 'offline', updatedAt: new Date().toISOString(),
                        } : s));
                      })}>下线</Button>
                  )}
                  {skill.verifyState === 'offline' && skill.version > 1 && (
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={busy}
                      onClick={() => runAction(() => rollbackSkill(skill.id, skill.version - 1), '已回滚到历史版本', () => {
                        setSkills(prev => prev.map(s => s.id === skill.id ? {
                          ...s,
                          verifyState: 'verified',
                          version: Math.max(1, s.version - 1),
                          updatedAt: new Date().toISOString(),
                        } : s));
                      })}>
                      <RotateCcw className="w-3 h-3" />回滚 v{skill.version - 1}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── 主页面 ─────────────────────────────────────────────────────────────────
export default function RsiEvolutionPage() {
  return (
    <div className="space-y-6 p-3 sm:p-4 md:p-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold flex items-center gap-2">
            <Activity className="w-5 h-5 text-primary" />RSI 自进化
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            评测驱动的自进化闭环：失败归因 → 优化提案 → 影子回归 → 验收写回
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground flex-wrap">
          <Badge variant="outline" className="text-[10px]">L1 用户偏好 · MAPL</Badge>
          <Badge variant="outline" className="text-[10px]">L2 用户品味 · PLRM</Badge>
          <Badge variant="outline" className="text-[10px]">L3 工作方式 · ARSE</Badge>
        </div>
      </div>

      <Tabs defaultValue="cycles" className="w-full">
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="cycles">闭环总览</TabsTrigger>
          <TabsTrigger value="policies">L1 策略</TabsTrigger>
          <TabsTrigger value="preferences">L2 品味</TabsTrigger>
          <TabsTrigger value="skills">L3 技能</TabsTrigger>
        </TabsList>
        <TabsContent value="cycles"><CycleOverviewTab /></TabsContent>
        <TabsContent value="policies"><PolicyTab /></TabsContent>
        <TabsContent value="preferences"><PreferenceTab /></TabsContent>
        <TabsContent value="skills"><SkillTab /></TabsContent>
      </Tabs>
    </div>
  );
}