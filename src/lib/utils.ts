import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** 作品标题默认取提示词的前 20 个字符（中文按字计数） */
export const WORK_TITLE_MAX_LENGTH = 20

/**
 * 作品标题统一生成规则：以用户提交生成任务时输入的提示词为准，
 * 压缩多余空白并截取前 20 个字符作为稳定摘要；提示词为空时兜底为明确的默认标题（严禁使用模型名称）。
 */
export function makeWorkTitle(promptText: string | null | undefined, fallback = '未命名作品'): string {
  const collapsed = String(promptText ?? '').replace(/\s+/g, ' ').trim()
  if (!collapsed) return fallback
  // Array.from 按 Unicode 字符切分，避免 emoji / 生僻字被截断成乱码
  const chars = Array.from(collapsed)
  return chars.length > WORK_TITLE_MAX_LENGTH
    ? `${chars.slice(0, WORK_TITLE_MAX_LENGTH).join('')}…`
    : collapsed
}
