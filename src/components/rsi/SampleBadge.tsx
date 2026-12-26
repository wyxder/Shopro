/**
 * 示例数据标识徽章（简洁克制，复用项目 Badge 变体）
 */
import { FlaskConical } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export default function SampleBadge({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={cn('text-[10px] text-info border-info/40 gap-1 shrink-0', className)}>
      <FlaskConical className="w-2.5 h-2.5" />
      示例数据 · 演示
    </Badge>
  );
}