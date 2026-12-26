/**
 * 示例态写操作守卫 Hook
 * 示例态下 guardWrite 静默返回 undefined（页面改走本地演示态，不发起后端请求）
 */
import { useCallback } from 'react';
import type { DataSource } from './index';

export function useSampleAware(source: DataSource) {
  const isSample = source === 'sample';

  const guardWrite = useCallback(<T>(fn: () => T): T | undefined => {
    if (source === 'sample') return undefined;
    return fn();
  }, [source]);

  return { isSample, guardWrite };
}