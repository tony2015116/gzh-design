/**
 * 排版密度（参考 Mars）：在当前字号、行距、段落间距的基础上整体缩放。
 *
 * 「标准」不做任何改动：方案和「排版」面板里调好的数值就是设计基准，
 * 紧凑和宽松只是往两边偏一点，所以换方案、换版式都不会被密度设置带歪。
 */
import type { TypographyConfig } from './typography';

export type DensityId = 'compact' | 'standard' | 'roomy';

export interface DensityScale {
  /** 正文字号 */
  font: number;
  /** 行距 */
  line: number;
  /** 段落间距 */
  spacing: number;
}

export const DENSITIES: { id: DensityId; name: string; hint: string; scale: DensityScale }[] = [
  { id: 'compact', name: '紧凑', hint: '字号略小、行距和段距收紧，一屏多看几行', scale: { font: 0.93, line: 0.92, spacing: 0.75 } },
  { id: 'standard', name: '标准', hint: '就是方案和「排版」面板里调好的数值', scale: { font: 1, line: 1, spacing: 1 } },
  { id: 'roomy', name: '宽松', hint: '字号略大、行距和段距放宽，读起来更舒展', scale: { font: 1.07, line: 1.08, spacing: 1.3 } },
];

export const DEFAULT_DENSITY: DensityId = 'standard';
export const DENSITY_IDS = DENSITIES.map((density) => density.id);

export function isDensityId(value: unknown): value is DensityId {
  return typeof value === 'string' && (DENSITY_IDS as string[]).includes(value);
}

/** 把密度套到排版数值上；标准密度原样返回同一个对象 */
export function applyDensity(typography: TypographyConfig, density: DensityId): TypographyConfig {
  const scale = (DENSITIES.find((item) => item.id === density) ?? DENSITIES[1]).scale;
  if (scale.font === 1 && scale.line === 1 && scale.spacing === 1) return typography;
  return {
    ...typography,
    bodySize: Math.round(typography.bodySize * scale.font * 2) / 2,
    lineHeight: Math.round(typography.lineHeight * scale.line * 100) / 100,
    paragraphSpacing: Math.round(typography.paragraphSpacing * scale.spacing),
  };
}
