/**
 * RSI 自进化页四分区示例构造器（纯函数、无副作用、不出网）
 * 覆盖闭环总览 / L1 策略 / L2 品味 / L3 技能的完整演示要素
 */
import type {
  OptimizationProposal, PersonalizationAdapter, PreferenceEvidence, RewardModel,
  RsiCycle, ShadowRegression, Skill, UserPolicy,
} from '@/types/rsi';

/** 与 RsiEvolutionPage 内的视图类型结构保持一致 */
export type RsiCycleWithDetails = RsiCycle & {
  proposals?: OptimizationProposal[];
  latestProposal?: OptimizationProposal | null;
  latestRegression?: ShadowRegression | null;
};


const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

export function getRsiCyclesSample(): RsiCycleWithDetails[] {
  const attribution = {
    conclusion: '抖音「精华液 28 天挑战」素材前 3 秒停留仅 1.2s（基线 2.4s），完播率 18.6% 低于目标 30%，根因为开场缺乏痛点冲击',
    evidence: [
      {
        metric: 'avg_watch_time' as const,
        value: 1.2,
        baseline: 2.4,
        changePct: -50,
        range: { from: daysAgo(14).slice(0, 10), to: daysAgo(0).slice(0, 10) },
        platform: 'douyin' as const,
      },
    ],
    confidence: 0.86,
    requiresManual: false,
  };

  const proposal: OptimizationProposal = {
    id: 'sample_proposal_001',
    cycleId: 'sample_cycle_001',
    proposalVersion: 2,
    targetRef: 'video_project:sp_1024',
    evalMetric: 'completion_rate',
    baselineRef: 'last_7d_baseline',
    passThreshold: 0.05,
    status: 'written_back',
    description: '将开场改为「痛点提问 + 效果对比」，并前置使用前后对比画面',
    createdAt: daysAgo(6),
  };

  const regression: ShadowRegression = {
    id: 'sample_regression_001',
    proposalId: 'sample_proposal_001',
    baselineRef: 'last_7d_baseline',
    sampleRange: { from: daysAgo(21).slice(0, 10), to: daysAgo(7).slice(0, 10) },
    result: [
      { metric: 'completion_rate', candidate: 0.312, baseline: 0.264, significant: true },
      { metric: 'ctr', candidate: 0.058, baseline: 0.052, significant: true },
      { metric: 'roas', candidate: 3.62, baseline: 3.18, significant: false },
    ],
    conclusion: 'passed',
    degraded: false,
    createdAt: daysAgo(5),
    finishedAt: daysAgo(4),
  };

  return [
    {
      id: 'sample_cycle_001',
      targetRef: 'video_project:sp_1024',
      trigger: 'metric_below_target',
      stage: 'writeback',
      status: 'written_back',
      cycleVersion: 3,
      attribution,
      note: '示例闭环：已完成四阶段并写回',
      createdAt: daysAgo(8),
      updatedAt: daysAgo(2),
      proposals: [proposal],
      latestProposal: proposal,
      latestRegression: regression,
    },
    {
      id: 'sample_cycle_002',
      targetRef: 'policy:sample_policy_003',
      trigger: 'user_flagged',
      stage: 'regression',
      status: 'regressing',
      cycleVersion: 1,
      attribution: {
        conclusion: 'L1 策略「口播节奏加快 15%」在长视频场景下平均观看时长下降 8.1%，需重新校准适用场景',
        evidence: [
          {
            metric: 'avg_watch_time' as const,
            value: 21.5,
            baseline: 23.4,
            changePct: -8.1,
            range: { from: daysAgo(10).slice(0, 10), to: daysAgo(3).slice(0, 10) },
          },
        ],
        confidence: 0.72,
        requiresManual: false,
      },
      note: '示例闭环：影子回归进行中',
      createdAt: daysAgo(3),
      updatedAt: daysAgo(1),
      proposals: [{
        id: 'sample_proposal_002',
        cycleId: 'sample_cycle_002',
        proposalVersion: 1,
        targetRef: 'policy:sample_policy_003',
        evalMetric: 'completion_rate',
        baselineRef: 'last_14d_baseline',
        passThreshold: 0.03,
        status: 'regressing',
        description: '仅在短视频（<60s）场景启用加快节奏策略，长视频保持原节奏',
        createdAt: daysAgo(2),
      }],
      latestProposal: {
        id: 'sample_proposal_002',
        cycleId: 'sample_cycle_002',
        proposalVersion: 1,
        targetRef: 'policy:sample_policy_003',
        evalMetric: 'completion_rate',
        baselineRef: 'last_14d_baseline',
        passThreshold: 0.03,
        status: 'regressing',
        description: '仅在短视频（<60s）场景启用加快节奏策略，长视频保持原节奏',
        createdAt: daysAgo(2),
      },
      latestRegression: null,
    },
  ];
}

export function getRsiPoliciesSample(): UserPolicy[] {
  return [
    {
      id: 'sample_policy_001',
      ownerType: 'user',
      ownerId: 'sample_user',
      scopeScene: '美妆护肤',
      scopePlatform: 'douyin',
      title: '美妆口播开头用痛点提问',
      content: '美妆类口播视频前 3 秒使用「你是不是也…」痛点提问句式，替代品牌介绍开场',
      status: 'candidate',
      version: 1,
      source: 'sample',
      fallback: false,
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
    },
    {
      id: 'sample_policy_002',
      ownerType: 'user',
      ownerId: 'sample_user',
      scopeScene: '食品饮料',
      scopePlatform: 'tiktok',
      title: '美食视频优先展示成品特写',
      content: '美食类视频前 2 秒先给成品特写与拉丝/爆汁镜头，再进入制作过程',
      status: 'confirmed',
      version: 2,
      source: 'sample',
      fallback: false,
      createdAt: daysAgo(5),
      updatedAt: daysAgo(3),
    },
    {
      id: 'sample_policy_003',
      ownerType: 'user',
      ownerId: 'sample_user',
      scopeScene: '通用',
      scopePlatform: 'all',
      title: '口播节奏加快 15%',
      content: '口播类视频语速在基线基础上加快 15%，缩短无效停顿',
      status: 'pending_approval',
      version: 3,
      source: 'sample',
      fallback: false,
      createdAt: daysAgo(7),
      updatedAt: daysAgo(1),
    },
    {
      id: 'sample_policy_004',
      ownerType: 'team',
      ownerId: 'sample_team',
      scopeScene: '数码家电',
      scopePlatform: 'bilibili',
      title: '数码测评先给结论',
      content: '数码测评视频前 5 秒直接给出购买建议结论，再展开参数与实测过程',
      status: 'active',
      version: 4,
      source: 'sample',
      fallback: false,
      createdAt: daysAgo(12),
      updatedAt: daysAgo(4),
    },
    {
      id: 'sample_policy_005',
      ownerType: 'user',
      ownerId: 'sample_user',
      scopeScene: '通用',
      scopePlatform: 'all',
      title: '通用口播风格',
      content: '未命中个性化策略时，采用平台通用口播风格与节奏',
      status: 'active',
      version: 1,
      source: 'sample',
      fallback: true,
      createdAt: daysAgo(30),
      updatedAt: daysAgo(30),
    },
  ];
}

export function getRsiEvidenceSample(): PreferenceEvidence[] {
  return [
    {
      id: 'sample_ev_001',
      kind: 'adopt',
      polarity: 'positive',
      sourceTaskId: 'task:video_gen_0091',
      sourceSuggestionId: 'sample_sug_001',
      payload: { qualityMetric: 'ctr', note: '采纳了「痛点提问开场」建议' },
      occurredAt: daysAgo(1),
    },
    {
      id: 'sample_ev_002',
      kind: 'modify',
      polarity: 'positive',
      sourceTaskId: 'task:video_gen_0088',
      sourceSuggestionId: 'sample_sug_002',
      payload: { qualityMetric: 'cvr', note: '修改后保留「效果对比」结构' },
      occurredAt: daysAgo(2),
    },
    {
      id: 'sample_ev_003',
      kind: 'retry',
      polarity: 'negative',
      sourceTaskId: 'task:video_gen_0085',
      sourceSuggestionId: null,
      payload: { qualityMetric: 'completion_rate', note: '开场快节奏版本完播率偏低后重试' },
      occurredAt: daysAgo(3),
    },
    {
      id: 'sample_ev_004',
      kind: 'select',
      polarity: 'positive',
      sourceTaskId: 'task:video_gen_0083',
      sourceSuggestionId: null,
      payload: { qualityMetric: 'roas', note: '在 3 个候选脚本中选择「限时福利」版本' },
      occurredAt: daysAgo(4),
    },
    {
      id: 'sample_ev_005',
      kind: 'abandon',
      polarity: 'negative',
      sourceTaskId: 'task:video_gen_0080',
      sourceSuggestionId: 'sample_sug_004',
      payload: { qualityMetric: 'roas', note: '放弃品牌 Logo 开场方案' },
      occurredAt: daysAgo(5),
    },
  ];
}

export function getRsiRewardModelSample(): RewardModel {
  return {
    id: 'sample_reward_model_001',
    coldStart: false,
    evidenceCount: 156,
    ranking: [
      { item: '痛点提问 + 效果对比开场', score: 0.92 },
      { item: '成品特写 + 拉丝镜头', score: 0.88 },
      { item: '限时福利 + 价格锚点', score: 0.85 },
      { item: '真人出镜测评', score: 0.79 },
      { item: '品牌故事铺陈', score: 0.41 },
    ],
    updatedAt: daysAgo(1),
  };
}

export function getRsiAdaptersSample(): PersonalizationAdapter[] {
  return [
    {
      id: 'sample_adapter_001',
      scope: 'user',
      name: '个人风格 LoRA（美妆口播）',
      enabled: true,
      activeVersion: 4,
      fallbackVersion: 3,
      updatedAt: daysAgo(1),
    },
    {
      id: 'sample_adapter_002',
      scope: 'team',
      name: '团队通用风格 LoRA',
      enabled: false,
      activeVersion: 2,
      fallbackVersion: 1,
      updatedAt: daysAgo(6),
    },
  ];
}

export function getRsiSkillsSample(): Skill[] {
  return [
    {
      id: 'sample_skill_001',
      name: '美妆短视频开场优化法',
      scene: '美妆护肤 · 抖音 / 小红书短视频',
      steps: [
        '前 3 秒用痛点提问建立共鸣（如「熬夜脸怎么救？」）',
        '紧接使用前后对比画面强化效果预期',
        '第 5 秒给出核心卖点与限时福利',
      ],
      effect: '完播率平均 +12%，CTR +8%',
      verifyState: 'verified',
      version: 3,
      sourceTrajectories: ['task:video_gen_0091', 'task:video_gen_0088'],
      createdAt: daysAgo(10),
      updatedAt: daysAgo(2),
    },
    {
      id: 'sample_skill_002',
      name: '食品类爆汁镜头拍摄法',
      scene: '食品饮料 · TikTok / 快手',
      steps: [
        '开场 2 秒给成品特写与爆汁/拉丝镜头',
        '中段展示制作过程的关键 3 步',
        '结尾给出试吃反馈与购买理由',
      ],
      effect: '平均观看时长 +18%，转化率 +6%',
      verifyState: 'pending_verified',
      version: 1,
      sourceTrajectories: ['task:video_gen_0083'],
      createdAt: daysAgo(3),
      updatedAt: daysAgo(3),
    },
    {
      id: 'sample_skill_003',
      name: '数码测评结论前置法',
      scene: '数码家电 · B站中长视频',
      steps: [
        '前 5 秒直接给出购买建议结论',
        '按参数、实测、竞品对比三段展开',
        '结尾补充适用人群与避坑提示',
      ],
      effect: '完播率 +9%，收藏率 +15%',
      verifyState: 'offline',
      version: 2,
      sourceTrajectories: ['task:video_gen_0075'],
      createdAt: daysAgo(20),
      updatedAt: daysAgo(5),
    },
  ];
}