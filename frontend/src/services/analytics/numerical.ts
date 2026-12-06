export interface ForecastResult {
  available: boolean;
  method: string;
  modelVersion: string;
  currentValue: number | null;
  predictedValue: number | null;
  horizonSteps: number;
  slope: number | null;
  reason?: string;
}

function finiteOnly(values: number[]): number[] {
  return values.filter((v) => typeof v === 'number' && Number.isFinite(v));
}

export function rollingMedian(values: number[]): number | null {
  const clean = finiteOnly(values);
  if (clean.length === 0) return null;
  const sorted = [...clean].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function medianAbsoluteDeviation(values: number[]): number | null {
  const clean = finiteOnly(values);
  const med = rollingMedian(clean);
  if (med === null) return null;
  const absDevs = clean.map((v) => Math.abs(v - med));
  return rollingMedian(absDevs);
}

export function robustZScore(value: number, baseline: number[]): number | null {
  if (!Number.isFinite(value)) return null;
  const clean = finiteOnly(baseline);
  if (clean.length < 3) return null;
  const med = rollingMedian(clean);
  const mad = medianAbsoluteDeviation(clean);
  if (med === null || mad === null || mad === 0) return null;
  return (0.6745 * (value - med)) / mad;
}

export function computeEwma(values: number[], alpha = 0.3): number | null {
  const clean = finiteOnly(values);
  if (clean.length === 0) return null;
  const clampedAlpha = Math.max(0.01, Math.min(1, alpha));
  let ewma = clean[0];
  for (let i = 1; i < clean.length; i += 1) {
    ewma = clampedAlpha * clean[i] + (1 - clampedAlpha) * ewma;
  }
  return Math.round(ewma * 1000) / 1000;
}

export function forecastLinearTrend(
  values: number[],
  horizonSteps = 3
): ForecastResult {
  const clean = finiteOnly(values);
  if (clean.length < 4) {
    return {
      available: false,
      method: 'browser_ols_linear_trend',
      modelVersion: 'browser-js-1.0.0',
      currentValue: clean.length > 0 ? clean[clean.length - 1] : null,
      predictedValue: null,
      horizonSteps,
      slope: null,
      reason: `Insufficient history (${clean.length}/4 samples required)`,
    };
  }

  const n = clean.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += i;
    sumY += clean[i];
    sumXY += i * clean[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  const slope = denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const targetX = n - 1 + Math.max(1, horizonSteps);
  const predicted = Math.round((intercept + slope * targetX) * 1000) / 1000;

  return {
    available: true,
    method: 'browser_ols_linear_trend',
    modelVersion: 'browser-js-1.0.0',
    currentValue: clean[n - 1],
    predictedValue: predicted,
    horizonSteps,
    slope: Math.round(slope * 10000) / 10000,
  };
}
