/**
 * 多平台分析页投放示例构造器（纯函数、无副作用、不出网）
 * 数据规模按小型演示账户收敛，避免示例数值过大影响图表阅读
 */
export interface AdPerformanceSampleRecord {
  id: string;
  platform: string;
  date: string;
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
  revenue: number;
  play_count: number;
  avg_watch_time: number;
  ctr: number;
  cvr: number;
  roas: number;
  /** 示例数据标识：true 时参与演示展示，不受授权门禁置零 */
  isSample?: boolean;
}

export const AD_SAMPLE_PLATFORMS = ['douyin', 'tiktok', 'xiaohongshu', 'kuaishou', 'bilibili'] as const;

const SAMPLE_MIN_IMPRESSIONS = 600;
const SAMPLE_MAX_IMPRESSIONS = 2000;
const SAMPLE_MIN_SPEND = 32;
const SAMPLE_MAX_SPEND = 100;

/** 生成精简版投放示例数据流（小型演示账户量级，便于图表清晰展示） */
export function buildAdPerformanceSample(days: number): AdPerformanceSampleRecord[] {
  const list: AdPerformanceSampleRecord[] = [];
  for (let dIndex = 0; dIndex < days; dIndex++) {
    const d = new Date();
    d.setDate(d.getDate() - (days - 1 - dIndex));
    const dateStr = d.toISOString().slice(0, 10);
    AD_SAMPLE_PLATFORMS.forEach((platform) => {
      const impressions = SAMPLE_MIN_IMPRESSIONS
        + Math.floor(Math.random() * (SAMPLE_MAX_IMPRESSIONS - SAMPLE_MIN_IMPRESSIONS));
      const clicks = Math.floor(impressions * (0.045 + Math.random() * 0.055));
      const conversions = Math.max(3, Math.floor(clicks * (0.035 + Math.random() * 0.045)));
      const spend = +(SAMPLE_MIN_SPEND + Math.random() * (SAMPLE_MAX_SPEND - SAMPLE_MIN_SPEND)).toFixed(2);
      const revenue = +(spend * (2.2 + Math.random() * 1.8)).toFixed(2);
      list.push({
        id: `demo_${dIndex}_${platform}`,
        platform,
        date: dateStr,
        impressions,
        clicks,
        conversions,
        spend,
        revenue,
        play_count: impressions,
        avg_watch_time: +(16 + Math.random() * 18).toFixed(1),
        ctr: +(clicks / impressions * 100).toFixed(2),
        cvr: +(conversions / clicks * 100).toFixed(2),
        roas: +(revenue / spend).toFixed(2),
        isSample: true,
      });
    });
  }
  return list;
}