import {
  type SegmentResult,
  type TestSample,
  testSampleSpeedKmh,
} from './models';

export interface Crossing {
  tMs: number;
  gapMs: number;
  lowConfidence: boolean;
}

const G = 9.80665;
const START_KMH = 0.5;
const END_KMH = 100.0;
const LOW_CONFIDENCE_GAP_MS = 800;
const MAX_SEGMENT_GAP_MS = 2500;

function makeCrossing(tMs: number, gapMs: number): Crossing {
  return {
    tMs,
    gapMs,
    lowConfidence: gapMs > LOW_CONFIDENCE_GAP_MS,
  };
}

/**
 * 1:1 port of Android PerformanceCalculator.java.
 */
export const PerformanceCalculator = {
  G,
  START_KMH,
  END_KMH,
  LOW_CONFIDENCE_GAP_MS,
  MAX_SEGMENT_GAP_MS,
  makeCrossing,

  crossing(samples: TestSample[] | null | undefined, threshold: number): Crossing | null {
    if (!samples || samples.length < 2) return null;

    let prev: TestSample | null = null;
    for (const sample of samples) {
      if (!sample) continue;
      const v = testSampleSpeedKmh(sample);
      if (!Number.isFinite(v) || v < 0.0) continue;

      if (Math.abs(v - threshold) < 1e-7) {
        const gap = prev === null ? 0 : Math.max(0, sample.tMs - prev.tMs);
        return makeCrossing(sample.tMs, gap);
      }

      if (prev !== null) {
        const pv = testSampleSpeedKmh(prev);
        if (pv < threshold && v > threshold) {
          const gap = sample.tMs - prev.tMs;
          if (gap <= 0) {
            prev = sample;
            continue;
          }
          const fraction = (threshold - pv) / (v - pv);
          const t = prev.tMs + fraction * gap;
          return makeCrossing(t, gap);
        }
      }
      prev = sample;
    }
    return null;
  },

  totalG(startKmh: number, endKmh: number, durationMs: number): number {
    if (durationMs <= 0.0) return Number.NaN;
    const deltaV = (endKmh - startKmh) / 3.6;
    return deltaV / (durationMs / 1000.0) / G;
  },

  segmentG(lowerKmh: number, upperKmh: number, durationMs: number): number {
    if (durationMs <= 0.0) return Number.NaN;
    const deltaV = (upperKmh - lowerKmh) / 3.6;
    return deltaV / (durationMs / 1000.0) / G;
  },

  segments(
    samples: TestSample[],
    t0Ms: number,
    _endMs: number,
    startKmh: number = START_KMH,
    endKmh: number = END_KMH,
  ): SegmentResult[] {
    const out: SegmentResult[] = [];
    if (!(endKmh > startKmh)) return out;

    const base = Math.floor(startKmh / 10.0) * 10.0;
    const count = Math.round((endKmh - base) / 10.0);
    if (count <= 0) return out;

    for (let i = 0; i < count; i++) {
      const lower = i === 0 ? startKmh : base + i * 10.0;
      const upper = Math.min(base + (i + 1) * 10.0, endKmh);

      const lo = i === 0 ? makeCrossing(t0Ms, 0) : PerformanceCalculator.crossing(samples, lower);
      const hi = PerformanceCalculator.crossing(samples, upper);

      if (!lo || !hi) {
        out.push({
          index: i,
          lowerKmh: lower,
          upperKmh: upper,
          durationMs: null,
          avgG: null,
          status: 'INSUFFICIENT',
          note: '缺样本',
        });
        continue;
      }

      const duration = hi.tMs - lo.tMs;
      if (duration <= 50.0) {
        out.push({
          index: i,
          lowerKmh: lower,
          upperKmh: upper,
          durationMs: null,
          avgG: null,
          status: 'INVALID',
          note: '时间异常',
        });
        continue;
      }

      const maxGap = Math.max(lo.gapMs, hi.gapMs);
      if (maxGap > MAX_SEGMENT_GAP_MS) {
        out.push({
          index: i,
          lowerKmh: lower,
          upperKmh: upper,
          durationMs: null,
          avgG: null,
          status: 'INSUFFICIENT',
          note: '间隔过大',
        });
        continue;
      }

      const g = PerformanceCalculator.segmentG(lower, upper, duration);
      if (!Number.isFinite(g) || g <= 0.0 || g > 1.5) {
        out.push({
          index: i,
          lowerKmh: lower,
          upperKmh: upper,
          durationMs: Math.round(duration),
          avgG: null,
          status: 'INVALID',
          note: 'G 异常',
        });
        continue;
      }

      const isLow = maxGap > LOW_CONFIDENCE_GAP_MS;
      out.push({
        index: i,
        lowerKmh: lower,
        upperKmh: upper,
        durationMs: Math.round(duration),
        avgG: g,
        status: isLow ? 'LOW' : 'OK',
        note: isLow ? `间隔 ${(maxGap / 1000.0).toFixed(1)} s` : '',
      });
    }

    return out;
  },

  maxGapMs(samples: TestSample[] | null | undefined, fromMs: number, toMs: number): number {
    if (!samples || samples.length < 2) return Number.MAX_SAFE_INTEGER;
    let max = 0;
    let prev: TestSample | null = null;
    for (const sample of samples) {
      if (!sample || sample.tMs < fromMs || sample.tMs > toMs) continue;
      if (prev !== null) {
        const gap = sample.tMs - prev.tMs;
        if (gap > max) max = gap;
      }
      prev = sample;
    }
    return prev === null ? Number.MAX_SAFE_INTEGER : max;
  },

  gpsRateHz(samples: TestSample[] | null | undefined, fromMs: number, toMs: number): number {
    if (!samples) return 0.0;
    let count = 0;
    let first = Number.NaN;
    let last = Number.NaN;
    for (const sample of samples) {
      if (!sample || sample.tMs < fromMs || sample.tMs > toMs) continue;
      if (Number.isNaN(first)) first = sample.tMs;
      last = sample.tMs;
      count++;
    }
    if (count < 2 || last <= first) return 0.0;
    return (count - 1) / ((last - first) / 1000.0);
  },

  distanceCrossing(
    samples: TestSample[] | null | undefined,
    t0Ms: number,
    t0Kmh: number,
    targetMeters: number,
  ): Crossing | null {
    if (!samples || samples.length === 0) return null;
    if (targetMeters <= 0.0) return makeCrossing(t0Ms, 0);

    let dist = 0.0;
    const v0Mps = t0Kmh / 3.6;
    let prev: TestSample | null = null;

    for (const sample of samples) {
      if (!sample || sample.tMs < t0Ms) continue;

      if (prev === null) {
        const dtSec = (sample.tMs - t0Ms) / 1000.0;
        if (dtSec <= 0.0) continue;
        const d = ((v0Mps + sample.speedMps) / 2.0) * dtSec;
        if (dist + d >= targetMeters) {
          const f = Math.max(0.0, Math.min(1.0, (targetMeters - dist) / d));
          return makeCrossing(t0Ms + f * (sample.tMs - t0Ms), Math.round(dtSec * 1000.0));
        }
        dist += d;
        prev = sample;
        continue;
      }

      const dtSec = (sample.tMs - prev.tMs) / 1000.0;
      if (dtSec <= 0.0) {
        prev = sample;
        continue;
      }
      const d = ((prev.speedMps + sample.speedMps) / 2.0) * dtSec;
      if (dist + d >= targetMeters) {
        const f = Math.max(0.0, Math.min(1.0, (targetMeters - dist) / d));
        return makeCrossing(prev.tMs + f * (sample.tMs - prev.tMs), Math.round(dtSec * 1000.0));
      }
      dist += d;
      prev = sample;
    }
    return null;
  },

  interpolateSpeed(samples: TestSample[] | null | undefined, tMs: number): number {
    if (!samples || samples.length === 0) return Number.NaN;
    let prev: TestSample | null = null;
    for (const sample of samples) {
      if (!sample) continue;
      if (sample.tMs >= tMs) {
        if (prev === null) return testSampleSpeedKmh(sample);
        if (sample.tMs === prev.tMs) return testSampleSpeedKmh(prev);
        const f = (tMs - prev.tMs) / (sample.tMs - prev.tMs);
        return (
          testSampleSpeedKmh(prev) + f * (testSampleSpeedKmh(sample) - testSampleSpeedKmh(prev))
        );
      }
      prev = sample;
    }
    return prev !== null ? testSampleSpeedKmh(prev) : Number.NaN;
  },

  formatSpeed(kmh: number): string {
    if (Math.abs(kmh - Math.round(kmh)) < 1e-6) {
      return kmh.toFixed(0);
    }
    return kmh.toFixed(1);
  },

  formatG(g: number): string {
    if (!Number.isFinite(g)) return '—';
    return `${g.toFixed(2)} g`;
  },
} as const;
