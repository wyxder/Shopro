import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CYCLE_STAGE_ORDER,
  canTransitionCycle,
  canTransitionPolicy,
  canTransitionSkill,
  canWriteback,
  detectAnomalyChange,
  feedbackToEvidence,
  isWritebackIdempotent,
  validateProposalInput,
} from '../supabase/functions/rsi-agent/logic.ts';

test('R-01 RSI 四阶段状态机不可跳步', () => {
  assert.deepEqual([...CYCLE_STAGE_ORDER], ['attribution', 'proposal', 'regression', 'writeback']);
  assert.equal(canTransitionCycle('pending_attribution', 'attributed'), true);
  assert.equal(canTransitionCycle('pending_attribution', 'proposal_ready'), false);
  assert.equal(canTransitionCycle('attributed', 'proposal_ready'), true);
  assert.equal(canTransitionCycle('attributed', 'regressing'), false);
  assert.equal(canTransitionCycle('proposal_ready', 'regressing'), true);
  assert.equal(canTransitionCycle('proposal_ready', 'awaiting_approval'), false);
  assert.equal(canTransitionCycle('regressing', 'awaiting_approval'), true);
  assert.equal(canTransitionCycle('regressing', 'regression_failed'), true);
  assert.equal(canTransitionCycle('awaiting_approval', 'written_back'), true);
  assert.equal(canTransitionCycle('written_back', 'rolled_back'), true);
});

test('R-02 L1 用户级策略五态状态机', () => {
  assert.equal(canTransitionPolicy('candidate', 'confirmed'), true);
  assert.equal(canTransitionPolicy('candidate', 'active'), false);
  assert.equal(canTransitionPolicy('confirmed', 'pending_approval'), true);
  assert.equal(canTransitionPolicy('pending_approval', 'active'), true);
  assert.equal(canTransitionPolicy('active', 'rolled_back'), true);
  assert.equal(canTransitionPolicy('rolled_back', 'active'), false);
});

test('R-03 优化提案三必填校验', () => {
  assert.equal(validateProposalInput({}).ok, false);
  assert.deepEqual(validateProposalInput({}).missing, ['eval_metric', 'baseline_ref', 'pass_threshold']);

  const missingThreshold = validateProposalInput({ evalMetric: 'roas', baselineRef: 'baseline_v7' });
  assert.equal(missingThreshold.ok, false);
  assert.deepEqual(missingThreshold.missing, ['pass_threshold']);

  assert.equal(validateProposalInput({ evalMetric: 'roas', baselineRef: 'baseline_v7', passThreshold: 0.05 }).ok, true);
  assert.equal(validateProposalInput({ evalMetric: 'roas', baselineRef: 'baseline_v7', passThreshold: '0.05' }).ok, true);
  assert.equal(validateProposalInput({ evalMetric: 'roas', baselineRef: 'baseline_v7', passThreshold: 'abc' }).ok, false);
  assert.equal(validateProposalInput({ evalMetric: '  ', baselineRef: 'baseline_v7', passThreshold: 0.05 }).ok, false);
});

test('R-04 异常波动阈值判定（默认 ±20%）', () => {
  assert.deepEqual(detectAnomalyChange(100, 125), { changePct: 25, anomalous: true });
  assert.deepEqual(detectAnomalyChange(100, 80), { changePct: -20, anomalous: true });
  assert.deepEqual(detectAnomalyChange(100, 110), { changePct: 10, anomalous: false });
  assert.deepEqual(detectAnomalyChange(0, 50), { changePct: 0, anomalous: false });
  assert.equal(detectAnomalyChange(100, 130, 30).anomalous, true);
  assert.equal(detectAnomalyChange(100, 130, 31).anomalous, false);
});

test('R-05 行为 → 偏好极性转换', () => {
  assert.deepEqual(feedbackToEvidence('adopted'), { kind: 'adopt', polarity: 'positive' });
  assert.deepEqual(feedbackToEvidence('ignored'), { kind: 'abandon', polarity: 'negative' });
  assert.deepEqual(feedbackToEvidence('invalid'), { kind: 'abandon', polarity: 'negative' });
  assert.equal(feedbackToEvidence('none'), null);
});

test('R-06 写回前置条件与幂等判定', () => {
  assert.equal(canWriteback('awaiting_approval', 'passed'), true);
  assert.equal(canWriteback('awaiting_approval', 'failed'), false);
  assert.equal(canWriteback('regression_failed', 'passed'), false);
  assert.equal(isWritebackIdempotent('written_back'), true);
  assert.equal(isWritebackIdempotent('awaiting_approval'), false);
});

test('R-07 技能三态状态机', () => {
  assert.equal(canTransitionSkill('pending_verified', 'verified'), true);
  assert.equal(canTransitionSkill('pending_verified', 'offline'), true);
  assert.equal(canTransitionSkill('verified', 'offline'), true);
  assert.equal(canTransitionSkill('offline', 'verified'), true);
  assert.equal(canTransitionSkill('verified', 'pending_verified'), false);
});