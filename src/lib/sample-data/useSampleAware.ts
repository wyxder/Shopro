/**
 * 示例态写操作拦截 Hook
 * 示例态下 guardWrite 统一 toast 提示并阻止写操作，不发起任何后端请求
 */
import { useCallback } from 'react';
import { toast } from 'sonner';
import type { DataSource } from './index';
import { assertWritable } from './index';

export function useSampleAware(source: DataSource) {
  const isSample = source === 'sample';

  const guardWrite = useCallback(<T>(fn: () => T): T | undefined => {
    try {
      assertWritable(source);
    } catch {
      toast.info('示例数据不可用于写回');
      return undefined;
    }
    return fn();
  }, [source]);

  return { isSample, guardWrite };
}