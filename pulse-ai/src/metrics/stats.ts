/** Estatística básica, sem dependências. Todas as funções ignoram NaN. */

const clean = (xs: readonly number[]) => xs.filter((x) => Number.isFinite(x));

export function mean(xs: readonly number[]): number | null {
  const v = clean(xs);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function quantile(xs: readonly number[], q: number): number | null {
  const v = clean(xs).sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return v[lo]! + (v[hi]! - v[lo]!) * (pos - lo);
}

export const median = (xs: readonly number[]) => quantile(xs, 0.5);

export function stdDev(xs: readonly number[]): number | null {
  const v = clean(xs);
  if (v.length < 2) return null;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
}

/** Desvio absoluto mediano escalado (≈ desvio-padrão em dados normais). Robusto a outliers. */
export function robustSpread(xs: readonly number[]): number | null {
  const m = median(xs);
  if (m === null || clean(xs).length < 3) return null;
  const mad = median(clean(xs).map((x) => Math.abs(x - m)));
  return mad === null ? null : mad * 1.4826;
}

/** Inclinação da regressão linear simples de y sobre x. */
export function slope(points: readonly { x: number; y: number }[]): number | null {
  if (points.length < 3) return null;
  const mx = points.reduce((a, p) => a + p.x, 0) / points.length;
  const my = points.reduce((a, p) => a + p.y, 0) / points.length;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.x - mx) * (p.y - my);
    den += (p.x - mx) ** 2;
  }
  return den === 0 ? null : num / den;
}

export const round = (x: number, digits = 0) => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};
