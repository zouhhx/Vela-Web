export interface SlmColors {
  bg: string;
  surface: string;
  surface2: string;
  surface3: string;
  gaugeTrack: string;
  text: string;
  muted: string;
  dim: string;
  accent: string;
  amber: string;
  red: string;
  sign: string;
  blue: string;
  green: string;
  mapBg: string;
  mapRoad: string;
  mapRoad2: string;
  mapPark: string;
  hairline: string;
  hairlineStrong: string;
  accentDim: string;
  redDim: string;
  amberDim: string;
  greenDim: string;
  /** Numeral ink on white speed-limit sign face (theme-invariant). */
  signInk: string;
}

export const DARK_COLORS: SlmColors = {
  bg: '#000000',
  surface: '#1C1C1E',
  surface2: '#2C2C2E',
  surface3: '#3A3A3C',
  gaugeTrack: '#1F1F21',
  text: '#FFFFFF',
  muted: '#98989D',
  dim: '#7C7C80',
  accent: '#0A84FF',
  amber: '#FF9F0A',
  red: '#FF453A',
  sign: '#FF3B30',
  blue: '#64D2FF',
  green: '#30D158',
  mapBg: '#0A0A0C',
  mapRoad: '#2C2C2E',
  mapRoad2: '#232325',
  mapPark: '#1C2A1E',
  hairline: 'rgba(255, 255, 255, 0.10)',
  hairlineStrong: 'rgba(255, 255, 255, 0.18)',
  accentDim: 'rgba(10, 132, 255, 0.16)',
  redDim: 'rgba(255, 69, 58, 0.18)',
  amberDim: 'rgba(255, 159, 10, 0.18)',
  greenDim: 'rgba(48, 209, 88, 0.18)',
  signInk: '#1A1C20',
};

export const LIGHT_COLORS: SlmColors = {
  bg: '#F2F2F7',
  surface: '#FFFFFF',
  surface2: '#F2F2F7',
  surface3: '#E5E5EA',
  gaugeTrack: '#D1D1D8',
  text: '#000000',
  muted: '#6E6E73',
  dim: '#84848A',
  accent: '#007AFF',
  amber: '#FF9500',
  red: '#FF3B30',
  sign: '#FF3B30',
  blue: '#32ADE6',
  green: '#34C759',
  mapBg: '#E8E8ED',
  mapRoad: '#C7C7CC',
  mapRoad2: '#D8D8DC',
  mapPark: '#DCE8DC',
  hairline: 'rgba(0, 0, 0, 0.06)',
  hairlineStrong: 'rgba(0, 0, 0, 0.12)',
  accentDim: 'rgba(0, 122, 255, 0.10)',
  redDim: 'rgba(255, 59, 48, 0.12)',
  amberDim: 'rgba(255, 149, 0, 0.12)',
  greenDim: 'rgba(52, 199, 89, 0.12)',
  signInk: '#1A1C20',
};

export interface SpringSpec {
  dampingRatio: number;
  stiffness: number;
}

export const SLM_MOTION = {
  /** 1 Hz GPS cruise speed gauge sweep: smooth, zero overshoot. */
  gaugeSpring: { dampingRatio: 0.9, stiffness: 110 } as SpringSpec,
  /** 20 Hz 0-100 acceleration gauge sweep. */
  accelGaugeSpring: { dampingRatio: 0.9, stiffness: 220 } as SpringSpec,
  /** Home <-> Expanded map (critically damped, ~580 ms velvety settling, interruptible). */
  mapTransitionSpring: { dampingRatio: 1.0, stiffness: 170 } as SpringSpec,
  /** Capsules, limit sign, segmented slider. */
  snappySpring: { dampingRatio: 0.82, stiffness: 620 } as SpringSpec,
  /** Physical press feedback. */
  pressSpring: { dampingRatio: 0.7, stiffness: 900 } as SpringSpec,
  fadeInMs: 200,
  fadeOutMs: 140,
  mapFadeInMs: 320,
  mapFadeOutMs: 240,
  pageTransitionMs: 300,
  themeColorMs: 240,
  severeHalfCycleMs: 900,
  searchingHalfCycleMs: 1400,
  flashHalfCycleMs: 520,
} as const;

export const SPEED_GAUGE_MAX_KMH = 160;
export const SPEED_GAUGE_START_ANGLE_DEG = 45;
export const SPEED_GAUGE_SWEEP_ANGLE_DEG = 270;

export function speedGaugeAngleDeg(speedKmh: number): number {
  const frac = Math.max(0, Math.min(1, speedKmh / SPEED_GAUGE_MAX_KMH));
  return SPEED_GAUGE_START_ANGLE_DEG + SPEED_GAUGE_SWEEP_ANGLE_DEG * frac;
}

/**
 * Semi-implicit Euler spring integrator with clamped substeps for rock-solid 60/120 Hz physics.
 */
export function stepSpring(
  value: number,
  velocity: number,
  target: number,
  spec: SpringSpec,
  dtSec: number,
): { value: number; velocity: number; settled: boolean } {
  const clampedDt = Math.max(0, Math.min(0.05, dtSec));
  if (clampedDt === 0) {
    return { value, velocity, settled: Math.abs(target - value) < 1e-4 && Math.abs(velocity) < 1e-4 };
  }
  const stiffness = spec.stiffness;
  const damping = 2 * spec.dampingRatio * Math.sqrt(stiffness);
  const substeps = clampedDt > 0.016 ? 2 : 1;
  const h = clampedDt / substeps;

  let x = value;
  let v = velocity;
  for (let i = 0; i < substeps; i++) {
    const force = -stiffness * (x - target) - damping * v;
    v += force * h;
    x += v * h;
  }

  const settled = Math.abs(target - x) < 1e-4 && Math.abs(v) < 1e-4;
  if (settled) {
    return { value: target, velocity: 0, settled: true };
  }
  return { value: x, velocity: v, settled: false };
}

let cachedReducedMotion: boolean | null = null;
let reducedMotionBound = false;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  if (!reducedMotionBound) {
    reducedMotionBound = true;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    cachedReducedMotion = mq.matches;
    mq.addEventListener?.('change', (e: MediaQueryListEvent) => {
      cachedReducedMotion = e.matches;
    });
  }
  return cachedReducedMotion ?? false;
}

/**
 * Smooth sine-like breathing curve (matches SlmMotion.SineBreathEasing).
 * Uses a single wall/monotonic phase so SpeedGauge, StatusBadge, IntervalAvgCircle,
 * and SevereEdgeGlow pulse in 100% locked synchronization.
 */
export function computeBreathAlpha(
  nowMs: number,
  minAlpha: number,
  maxAlpha: number,
  halfCycleMs: number,
): number {
  const phase = (nowMs % (halfCycleMs * 2)) / (halfCycleMs * 2);
  // 0.5 * (1 + cos(2*pi*phase)) starts at 1.0, smoothly dips to 0.0 at halfCycleMs, returns to 1.0
  const wave = 0.5 * (1 + Math.cos(phase * Math.PI * 2));
  return minAlpha + (maxAlpha - minAlpha) * wave;
}

export function computeSeverePulseAlpha(nowMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return 1.0;
  return computeBreathAlpha(nowMs, 0.56, 1.0, SLM_MOTION.severeHalfCycleMs);
}

export function computeSearchingBreathAlpha(nowMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0.6;
  return computeBreathAlpha(nowMs, 0.45, 0.78, SLM_MOTION.searchingHalfCycleMs);
}

export function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function lerpHexColor(aHex: string, bHex: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const [ar, ag, ab] = parseHexRgb(aHex);
  const [br, bg, bb] = parseHexRgb(bHex);
  const r = Math.round(ar + (br - ar) * clamped);
  const g = Math.round(ag + (bg - ag) * clamped);
  const b = Math.round(ab + (bb - ab) * clamped);
  return `rgb(${r}, ${g}, ${b})`;
}

export function hexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(4)})`;
}
