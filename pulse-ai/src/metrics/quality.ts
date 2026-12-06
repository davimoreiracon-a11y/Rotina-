import type { DataSource, QualityLevel } from '../domain/types';

export interface QualityInput {
  /** Fração das amostras esperadas que existem (0–1). Use 1 quando não houver expectativa. */
  coverage: number;
  /** Fração das amostras dentro da faixa fisiológica plausível e sem saltos (0–1). */
  consistency: number;
  /** Origens envolvidas. */
  sources: readonly DataSource[];
  /** O valor é estimado/derivado e não uma leitura direta. */
  estimated?: boolean;
  /** O algoritmo do dispositivo não é documentado. */
  opaqueMethod?: boolean;
  /** Número de amostras usadas. */
  n: number;
  /** Mínimo de amostras para que qualquer conclusão seja feita. */
  minN: number;
}

export interface QualityAssessment {
  level: QualityLevel;
  reasons: string[];
}

export const QUALITY_LABEL: Record<QualityLevel, string> = {
  good: 'Boa qualidade',
  limited: 'Qualidade limitada',
  suspect: 'Suspeito',
  insufficient: 'Insuficiente',
};

/**
 * Classificação única de qualidade usada por todas as métricas.
 * Ordem de precedência: insuficiente → suspeito → limitado → bom.
 */
export function assessQuality(q: QualityInput): QualityAssessment {
  const reasons: string[] = [];
  if (q.n < q.minN || q.coverage < 0.25) {
    if (q.n < q.minN) reasons.push(`Apenas ${q.n} de ${q.minN} amostras mínimas.`);
    if (q.coverage < 0.25) reasons.push(`Cobertura de ${Math.round(q.coverage * 100)}% do período.`);
    return { level: 'insufficient', reasons };
  }
  if (q.consistency < 0.8) {
    reasons.push(`${Math.round((1 - q.consistency) * 100)}% das leituras são inconsistentes.`);
    return { level: 'suspect', reasons };
  }
  if (q.coverage < 0.6) reasons.push(`Cobertura parcial (${Math.round(q.coverage * 100)}%).`);
  if (q.consistency < 0.95) reasons.push('Algumas leituras inconsistentes foram descartadas.');
  if (q.estimated) reasons.push('Valor estimado, não medido diretamente.');
  if (q.opaqueMethod) reasons.push('Algoritmo do dispositivo não documentado.');
  if (q.sources.length && q.sources.every((s) => s === 'manual')) reasons.push('Somente registros manuais.');
  return { level: reasons.length ? 'limited' : 'good', reasons };
}

const RANK: Record<QualityLevel, number> = { good: 3, limited: 2, suspect: 1, insufficient: 0 };
export const worstQuality = (...qs: QualityLevel[]): QualityLevel =>
  qs.reduce((a, b) => (RANK[b] < RANK[a] ? b : a), 'good' as QualityLevel);
export const qualityAtLeast = (q: QualityLevel, min: QualityLevel) => RANK[q] >= RANK[min];
