/**
 * 导出成片写入 materials 素材库的载荷构造器。
 * 与数据库 materials 表约束（type 仅允许 image/video）保持一致，可独立单元测试。
 */

export interface ExportMaterialInput {
  userId: string;
  title: string;
  url: string;
  sizeBytes: number;
  durationSec: number;
  resolution: '1080p' | '720p' | '4k';
}

export interface ExportMaterialPayload {
  user_id: string;
  name: string;
  type: 'video';
  url: string;
  size: number;
  duration_sec: number;
  tags: string[];
}

export const buildExportMaterialPayload = (input: ExportMaterialInput): ExportMaterialPayload => ({
  user_id: input.userId,
  name: input.title.trim() || '未命名剪辑成片',
  type: 'video',
  url: input.url,
  size: Math.max(0, Math.round(input.sizeBytes)),
  duration_sec: Math.max(0, Math.round(input.durationSec)),
  tags: ['剪辑导出', '成片', input.resolution.toUpperCase()],
});