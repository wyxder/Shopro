/**
 * 视频剪辑时间轴的纯计算工具。
 * 抽离自 VideoEditPage，保证拖拽/裁剪/播放跳转换算可独立单元测试。
 */

export interface ClipTrimInput {
  start: number;
  duration: number;
  sourceStart?: number;
}

export interface ClipTrimResult {
  start: number;
  duration: number;
  sourceStart: number;
}

/**
 * 计算拖动片段后的起始时间：
 * 按真实 px/秒精确换算（缩放后仍与指针 1:1 对齐），并吸附到最近的时间点。
 */
export const computeMovedClipStart = (
  initialStart: number,
  deltaPx: number,
  pxPerSec: number,
  snapPoints: number[] = [],
  snapThresholdPx = 8,
): number => {
  if (!Number.isFinite(pxPerSec) || pxPerSec <= 0) return Math.max(0, initialStart);
  const raw = initialStart + deltaPx / pxPerSec;
  const threshold = snapThresholdPx / pxPerSec;
  let result = raw;
  let best = Number.POSITIVE_INFINITY;
  for (const point of snapPoints) {
    if (!Number.isFinite(point)) continue;
    const dist = Math.abs(raw - point);
    if (dist <= threshold && dist < best) {
      best = dist;
      result = point;
    }
  }
  return Math.max(0, Math.round(result * 10) / 10);
};

/**
 * 计算片段边缘裁剪结果。
 * - edge=left：调整入点，出点保持不动，同时累加 sourceStart；
 * - edge=right：保持入点不动，只调整时长。
 */
export const computeTrimmedClip = (
  initial: ClipTrimInput,
  edge: 'left' | 'right',
  deltaPx: number,
  pxPerSec: number,
  timelineDuration: number,
  minDuration = 0.2,
): ClipTrimResult => {
  const safePx = Number.isFinite(pxPerSec) && pxPerSec > 0 ? pxPerSec : 1;
  const dt = deltaPx / safePx;
  if (edge === 'left') {
    const maxStart = initial.start + initial.duration - minDuration;
    const newStart = Math.max(0, Math.min(maxStart, initial.start + dt));
    const delta = newStart - initial.start;
    return {
      start: Number(newStart.toFixed(2)),
      duration: Number((initial.duration - delta).toFixed(2)),
      sourceStart: Number(Math.max(0, (initial.sourceStart ?? 0) + delta).toFixed(2)),
    };
  }
  const maxDuration = Math.max(minDuration, timelineDuration - initial.start);
  const newDuration = Math.max(minDuration, Math.min(maxDuration, initial.duration + dt));
  return {
    start: initial.start,
    duration: Number(newDuration.toFixed(2)),
    sourceStart: initial.sourceStart ?? 0,
  };
};

/** 查找相邻片段边界（上一段/下一段跳转）。 */
export const findAdjacentTimelineTime = (
  points: number[],
  current: number,
  direction: 1 | -1,
  epsilon = 0.05,
): number | undefined => {
  const sorted = Array.from(new Set(points.filter(Number.isFinite))).sort((a, b) => a - b);
  return direction > 0
    ? sorted.find(p => p > current + epsilon)
    : [...sorted].reverse().find(p => p < current - epsilon);
};