/**
 * RSI 智能数据分析与自进化 —— 跨端共享强类型契约
 * 与 supabase/functions/rsi-agent 各 action 的入/出参保持一致
 * 约定：枚举一律使用 union 类型，禁止 any
 */

// ─── 通用平台与状态 ─────────────────────────────────────────────────────────
export type Platform = 'douyin' | 'tiktok' | 'xiaohongshu' | 'kuaishou' | 'bilibili';

export type JobStatus = 'pending' | 'running' | 'success' | 'failed' | 'partial';

export type SuggestionPriority = 'high' | 'medium' | 'low';

export type SuggestionFeedback = 'none' | 'adopted' | 'ignored' | 'invalid';

export type QualityMetric = 'completion_rate' | 'ctr' | 'cvr' | 'roas';

export type MetricKey =
  | 'impressions' | 'clicks' | 'conversions' | 'spend' | 'revenue'
  | 'play_count' | 'avg_watch_time' | 'ctr' | 'cvr' | 'roas';

// ─── 智能分析域 ─────────────────────────────────────────────────────────────
export interface AnalysisRequest {
  platforms: Platform[];
  dateFrom: string;
  dateTo: string;
  projectId?: string;
}

export interface MetricEvidence {
  metric: MetricKey;
  value: number;
  baseline?: number;
  changePct?: number;
  range: { from: string; to: string };
  platform?: Platform;
}

export interface AnalysisAnomaly {
  metric: MetricEvidence;
  reasonHint: string;
}

export interface AnalysisDataQuality {
  incomplete: boolean;
  missingPlatforms: Platform[];
  note?: string | null;
}

export interface AnalysisReport {
  jobId: string;
  status: JobStatus;
  statistics: { from: string; to: string; refreshedAt: string };
  dataQuality: AnalysisDataQuality;
  summary: string;
  anomalies: AnalysisAnomaly[];
  sufficientData: boolean;
  metrics?: Partial<Record<MetricKey, number>>;
}

export interface DecisionSuggestion {
  id: string;
  jobId: string | null;
  action: string;
  priority: SuggestionPriority;
  evidence: MetricEvidence[];
  expectedImpact: { lowPct: number; highPct: number; confidence: number };
  qualityMetric: QualityMetric;
  feedback: SuggestionFeedback;
  conflictGroup?: string | null;
  conflictNote?: string | null;
  createdAt?: string;
}

export interface AnalyzeResult {
  job: { id: string; status: JobStatus };
}

export interface AnalysisJob {
  id: string;
  projectId: string | null;
  platforms: Platform[];
  dateFrom: string;
  dateTo: string;
  status: JobStatus;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── RSI 闭环域 ─────────────────────────────────────────────────────────────
export type CycleStage = 'attribution' | 'proposal' | 'regression' | 'writeback';

export type CycleStatus =
  | 'pending_attribution' | 'attributed' | 'proposal_ready'
  | 'regressing' | 'regression_passed' | 'regression_failed'
  | 'awaiting_approval' | 'written_back' | 'rolled_back'
  | 'blocked' | 'manual' | 'archived';

export type CycleTrigger = 'metric_below_target' | 'user_flagged' | 'manual';

export interface AttributionResult {
  conclusion: string;
  evidence: MetricEvidence[];
  confidence: number;
  requiresManual: boolean;
}

export interface RsiCycle {
  id: string;
  targetRef: string;
  trigger: CycleTrigger;
  stage: CycleStage;
  status: CycleStatus;
  cycleVersion: number;
  attribution: AttributionResult | null;
  note?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export type ProposalStatus =
  'draft' | 'awaiting_regression' | 'regressing' | 'passed' | 'rejected' | 'written_back';

export interface OptimizationProposal {
  id: string;
  cycleId: string;
  proposalVersion: number;
  targetRef: string;
  evalMetric: string;
  baselineRef: string;
  passThreshold: number;
  status: ProposalStatus;
  description?: string | null;
  createdAt?: string;
}

export interface ShadowRegressionMetric {
  metric: string;
  candidate: number;
  baseline: number;
  significant: boolean;
}

export interface ShadowRegression {
  id: string;
  proposalId: string;
  baselineRef: string;
  sampleRange: { from: string; to: string };
  result: ShadowRegressionMetric[];
  conclusion: 'passed' | 'failed';
  degraded: boolean;
  createdAt?: string;
  finishedAt?: string | null;
}

// ─── L1 MAPL 策略域 ─────────────────────────────────────────────────────────
export type PolicyStatus = 'candidate' | 'confirmed' | 'pending_approval' | 'active' | 'rolled_back';

export type PolicyOwnerType = 'user' | 'team';

export interface UserPolicy {
  id: string;
  ownerType: PolicyOwnerType;
  ownerId: string;
  scopeScene: string | null;
  scopePlatform: string | null;
  title: string;
  content: string;
  status: PolicyStatus;
  version: number;
  source?: string;
  fallback?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface UserPolicyVersion {
  id: string;
  policyId: string;
  version: number;
  snapshot: Record<string, unknown>;
  createdAt: string;
}

export interface PolicyQuery {
  keyword?: string;
  scene?: string;
  platform?: string;
}

export interface PolicyEdits {
  title?: string;
  content?: string;
  scopeScene?: string | null;
  scopePlatform?: string | null;
}

// ─── L2 PLRM 品味域 ─────────────────────────────────────────────────────────
export type EvidenceKind = 'adopt' | 'modify' | 'retry' | 'select' | 'abandon';

export type EvidencePolarity = 'positive' | 'negative';

export interface PreferenceEvidence {
  id: string;
  kind: EvidenceKind;
  polarity: EvidencePolarity;
  sourceTaskId: string | null;
  sourceSuggestionId?: string | null;
  payload?: Record<string, unknown>;
  occurredAt: string;
}

export interface EvidenceFilter {
  kind?: EvidenceKind;
  polarity?: EvidencePolarity;
  from?: string;
  to?: string;
}

export interface RewardModel {
  id: string;
  coldStart: boolean;
  evidenceCount: number;
  ranking: { item: string; score: number }[];
  updatedAt?: string;
}

export interface PersonalizationAdapter {
  id: string;
  scope: 'user' | 'team';
  name: string;
  enabled: boolean;
  activeVersion: number;
  fallbackVersion: number | null;
  updatedAt?: string;
}

// ─── L3 ARSE 技能域 ─────────────────────────────────────────────────────────
export type SkillVerifyState = 'pending_verified' | 'verified' | 'offline';

export interface Skill {
  id: string;
  name: string;
  scene: string;
  steps: string[];
  effect: string | null;
  effectMetric?: Record<string, unknown>;
  verifyState: SkillVerifyState;
  version: number;
  sourceTrajectories?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface SkillVersion {
  id: string;
  skillId: string;
  version: number;
  snapshot: Record<string, unknown>;
  createdAt: string;
}

// ─── 错误码 ─────────────────────────────────────────────────────────────────
export const RSI_ERROR_CODES = {
  AUTH_REQUIRED: 4001,
  INVALID_RANGE: 4002,
  DATA_QUALITY: 4003,
  INVALID_STATE: 4100,
  PROPOSAL_INCOMPLETE: 4101,
  REGRESSION_NOT_PASSED: 4102,
  WRITEBACK_CONFLICT: 4103,
  ROLLBACK_FAILED: 4104,
  PREREQUISITE_NOT_MET: 4105,
  POLICY_ISOLATION: 4201,
  SAMPLE_READONLY: 4300,
  ANALYSIS_TIMEOUT: 5001,
} as const;

export type RsiErrorCode = (typeof RSI_ERROR_CODES)[keyof typeof RSI_ERROR_CODES];
/** 变异类请求可选来源标记：source='sample' 时后端拒绝写回（SAMPLE_READONLY 4300） */
export interface MutationSourceGuard {
  source?: 'real' | 'sample';
}