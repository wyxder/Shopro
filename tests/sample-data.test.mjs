import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertWritable,
  resolveDataSource,
  resolveNode,
  SampleReadOnlyError,
} from '../src/lib/sample-data/index.ts';
import {
  getAnalysisReportSample,
  getDecisionSuggestionsSample,
} from '../src/lib/sample-data/analysisSample.ts';
import {
  getRsiAdaptersSample,
  getRsiCyclesSample,
  getRsiEvidenceSample,
  getRsiPoliciesSample,
  getRsiRewardModelSample,
  getRsiSkillsSample,
} from '../src/lib/sample-data/rsiSample.ts';
import {
  AD_SAMPLE_PLATFORMS,
  buildAdPerformanceSample,
} from '../src/lib/sample-data/adPerformanceSample.ts';
import { RSI_ERROR_CODES } from '../src/types/rsi.ts';

// ─── 来源适配与只读守卫 ─────────────────────────────────────────────────────
test('S-01 resolveDataSource 真实优先替换', () => {
  assert.deepEqual(resolveDataSource([1, 2], [9]), { data: [1, 2], source: 'real' });
  assert.deepEqual(resolveDataSource([], [9]), { data: [9], source: 'sample' });
  assert.deepEqual(resolveDataSource(null, [9]), { data: [9], source: 'sample' });
  assert.deepEqual(resolveDataSource(undefined, [9]), { data: [9], source: 'sample' });
});

test('S-02 resolveNode 真实优先替换', () => {
  assert.deepEqual(resolveNode({ a: 1 }, { a: 2 }), { data: { a: 1 }, source: 'real' });
  assert.deepEqual(resolveNode(null, { a: 2 }), { data: { a: 2 }, source: 'sample' });
  assert.deepEqual(resolveNode(undefined, { a: 2 }), { data: { a: 2 }, source: 'sample' });
});

test('S-03 assertWritable 示例态抛出只读错误', () => {
  assert.doesNotThrow(() => assertWritable('real'));
  assert.throws(
    () => assertWritable('sample'),
    (err) => err instanceof SampleReadOnlyError && err.message === '示例数据不可用于写回',
  );
});

// ─── 数据分析示例 ──────────────────────────────────────────────────────────
test('S-04 数据分析示例报告字段完整且核心指标非零', () => {
  const report = getAnalysisReportSample('2026-12-01', '2026-12-14');
  assert.equal(report.statistics.from, '2026-12-01');
  assert.equal(report.statistics.to, '2026-12-14');
  assert.equal(report.sufficientData, true);
  assert.ok(report.summary.length > 0);
  assert.ok(report.anomalies.length >= 1);
  assert.ok(report.anomalies.every((a) => a.reasonHint.length > 0));

  const metrics = report.metrics;
  for (const key of ['impressions', 'clicks', 'conversions', 'spend', 'revenue', 'ctr', 'cvr', 'roas']) {
    assert.equal(typeof metrics[key], 'number', `${key} 应为数值`);
    assert.ok(metrics[key] > 0, `${key} 示例值应为非零`);
  }
  assert.ok(metrics.impressions < 200000, '示例曝光量应保持小型演示量级');
  assert.ok(metrics.revenue < 50000, '示例营收应保持小型演示量级');
});

test('S-12 多平台分析示例数据为小型演示量级', () => {
  const rows = buildAdPerformanceSample(14);
  assert.equal(rows.length, 14 * AD_SAMPLE_PLATFORMS.length);
  assert.equal(new Set(rows.map((r) => r.platform)).size, AD_SAMPLE_PLATFORMS.length);

  const totalImpressions = rows.reduce((a, r) => a + r.impressions, 0);
  assert.ok(totalImpressions > 0 && totalImpressions < 200000, `总曝光 ${totalImpressions} 应在小型演示量级`);
  for (const r of rows) {
    assert.ok(r.impressions >= 600 && r.impressions <= 2000, '单条曝光应在 600~2000');
    assert.ok(r.spend >= 32 && r.spend <= 100, '单条消耗应在 32~100');
    assert.ok(r.revenue > r.spend, '示例营收应大于消耗');
    assert.ok(r.ctr > 0 && r.cvr > 0 && r.roas > 0);
    assert.equal(r.isSample, true);
  }
});

test('S-05 决策建议示例含行动项/优先级/证据/预期影响且支持反馈演示', () => {
  const suggestions = getDecisionSuggestionsSample();
  assert.ok(suggestions.length >= 3);
  for (const s of suggestions) {
    assert.ok(s.action.length > 0);
    assert.ok(['high', 'medium', 'low'].includes(s.priority));
    assert.ok(s.evidence.length >= 1);
    assert.ok(typeof s.expectedImpact.lowPct === 'number');
    assert.ok(typeof s.expectedImpact.highPct === 'number');
    assert.ok(typeof s.expectedImpact.confidence === 'number');
    assert.equal(s.feedback, 'none');
  }
  assert.ok(suggestions.some((s) => s.conflictGroup), '至少一组冲突演示');
});

// ─── RSI 四分区示例 ────────────────────────────────────────────────────────
test('S-06 闭环总览示例覆盖四阶段与归因/回归结果', () => {
  const cycles = getRsiCyclesSample();
  assert.ok(cycles.length >= 1);
  const full = cycles.find((c) => c.stage === 'writeback');
  assert.ok(full, '至少一条处于验收写回阶段的示例闭环');
  assert.ok(full.attribution && full.attribution.conclusion.length > 0);
  assert.ok(full.latestProposal, '含优化提案');
  assert.ok(full.latestRegression, '含影子回归结果');
  assert.equal(full.latestRegression.conclusion, 'passed');
  assert.ok(cycles.every((c) => c.id.startsWith('sample_')));
});

test('S-07 L1 策略示例覆盖多状态', () => {
  const policies = getRsiPoliciesSample();
  const statuses = new Set(policies.map((p) => p.status));
  for (const status of ['candidate', 'confirmed', 'pending_approval', 'active']) {
    assert.ok(statuses.has(status), `覆盖状态 ${status}`);
  }
  for (const p of policies) {
    assert.ok(p.title.length > 0 && p.content.length > 0);
    assert.ok(p.version >= 1);
  }
});

test('S-08 L2 偏好证据覆盖类型与正负极性', () => {
  const evidence = getRsiEvidenceSample();
  const kinds = new Set(evidence.map((e) => e.kind));
  for (const kind of ['adopt', 'modify', 'retry', 'select']) {
    assert.ok(kinds.has(kind), `覆盖证据类型 ${kind}`);
  }
  const polarities = new Set(evidence.map((e) => e.polarity));
  assert.ok(polarities.has('positive') && polarities.has('negative'));
});

test('S-09 奖励模型与个性化适配示例完整', () => {
  const reward = getRsiRewardModelSample();
  assert.equal(typeof reward.coldStart, 'boolean');
  assert.ok(reward.evidenceCount > 0);
  assert.ok(reward.ranking.length > 0);
  assert.ok(reward.ranking.every((r) => typeof r.score === 'number'));

  const adapters = getRsiAdaptersSample();
  const scopes = new Set(adapters.map((a) => a.scope));
  assert.ok(scopes.has('user') && scopes.has('team'));
  for (const a of adapters) {
    assert.ok(a.activeVersion >= 1);
    assert.equal(typeof a.enabled, 'boolean');
  }
});

test('S-10 L3 技能示例覆盖验证状态且要素完整', () => {
  const skills = getRsiSkillsSample();
  const states = new Set(skills.map((s) => s.verifyState));
  for (const state of ['pending_verified', 'verified', 'offline']) {
    assert.ok(states.has(state), `覆盖技能状态 ${state}`);
  }
  for (const s of skills) {
    assert.ok(s.name.length > 0 && s.scene.length > 0);
    assert.ok(s.steps.length > 0);
    assert.ok(s.effect);
    assert.ok(s.version >= 1);
  }
});
test('S-11 示例只读错误码与后端守卫一致', () => {
  assert.equal(RSI_ERROR_CODES.SAMPLE_READONLY, 4300);
});