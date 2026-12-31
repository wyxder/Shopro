import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMovedClipStart,
  computeTrimmedClip,
  findAdjacentTimelineTime,
} from '../src/lib/timeline.ts';

test('computeMovedClipStart：缩放后按真实 px/秒换算', () => {
  assert.equal(computeMovedClipStart(10, 40, 20, []), 12);
  assert.equal(computeMovedClipStart(10, 40, 80, []), 10.5);
  assert.equal(computeMovedClipStart(10, -200, 20, []), 0);
});

test('computeMovedClipStart：吸附阈值内落到时间点，阈值外保持自由位置', () => {
  assert.equal(computeMovedClipStart(10, 40, 20, [12]), 12);
  assert.equal(computeMovedClipStart(10, 100, 20, [12]), 15);
  assert.equal(computeMovedClipStart(10, 42, 20, [10.8, 12]), 12);
  assert.equal(computeMovedClipStart(10, 20, 20, [10.8, 12]), 10.8);
});

test('computeTrimmedClip：左边缘裁剪保持出点并推进 sourceStart', () => {
  const result = computeTrimmedClip({ start: 5, duration: 10, sourceStart: 2 }, 'left', -40, 20, 30);
  assert.deepEqual(result, { start: 3, duration: 12, sourceStart: 0 });
});

test('computeTrimmedClip：左边缘不允许越过出点（最小 0.2 秒）', () => {
  const result = computeTrimmedClip({ start: 5, duration: 2, sourceStart: 1 }, 'left', 999, 20, 30);
  assert.equal(result.start, 6.8);
  assert.equal(result.duration, 0.2);
  assert.equal(result.sourceStart, 2.8);
});

test('computeTrimmedClip：右边缘裁剪受时间轴时长限制', () => {
  const result = computeTrimmedClip({ start: 5, duration: 10, sourceStart: 2 }, 'right', 1000, 20, 30);
  assert.deepEqual(result, { start: 5, duration: 25, sourceStart: 2 });
  const shrink = computeTrimmedClip({ start: 5, duration: 10, sourceStart: 2 }, 'right', -300, 20, 30);
  assert.deepEqual(shrink, { start: 5, duration: 0.2, sourceStart: 2 });
});

test('findAdjacentTimelineTime：正确寻找上/下一片段边界', () => {
  const points = [0, 6, 6, 12, 30];
  assert.equal(findAdjacentTimelineTime(points, 6, 1), 12);
  assert.equal(findAdjacentTimelineTime(points, 6, -1), 0);
  assert.equal(findAdjacentTimelineTime(points, 30, 1), undefined);
});