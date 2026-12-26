/**
 * 示例数据来源与只读守卫 —— 纯前端强类型契约（不新增后端 action、不出网）
 * 约定：真实数据优先，真实为空时才以示例填充并标记 source:'sample'
 */
export type DataSource = 'real' | 'sample';

export interface Sourced<T> {
  data: T;
  source: DataSource; // 'sample' 时页面进入示例态（只读、带示例标识）
}

export class SampleReadOnlyError extends Error {
  constructor(message = '示例数据不可用于写回') {
    super(message);
    this.name = 'SampleReadOnlyError';
  }
}

/** 真实优先：真实非空 → real；否则 → 用示例填充并标记 sample */
export function resolveDataSource<T>(
  real: T[] | null | undefined,
  sample: T[],
): Sourced<T[]> {
  if (real && real.length > 0) return { data: real, source: 'real' };
  return { data: sample, source: 'sample' };
}

/** 单对象场景（如智能分析报告、奖励模型） */
export function resolveNode<T>(real: T | null | undefined, sample: T): Sourced<T> {
  if (real != null) return { data: real, source: 'real' };
  return { data: sample, source: 'sample' };
}

/** 写操作前统一校验来源：示例态抛出只读错误 */
export function assertWritable(source: DataSource): void {
  if (source === 'sample') throw new SampleReadOnlyError();
}