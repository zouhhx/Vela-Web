export type TestModeId = 'ZERO_100' | 'SIXTY_160' | 'HUNDRED_200' | 'ZERO_200' | 'ZERO_400M';

export type TestModeKind = 'STATIONARY_SPEED' | 'ROLLING_SPEED' | 'STATIONARY_DISTANCE';

export interface TestModeSpec {
  readonly id: TestModeId;
  readonly label: string;
  readonly kind: TestModeKind;
  readonly displayStartKmh: number;
  readonly startThresholdKmh: number;
  readonly endKmh: number;
  readonly distanceMeters: number;
  readonly timeoutMs: number;
}

export const TEST_MODES: Record<TestModeId, TestModeSpec> = {
  ZERO_100: {
    id: 'ZERO_100',
    label: '0–100 km/h',
    kind: 'STATIONARY_SPEED',
    displayStartKmh: 0.0,
    startThresholdKmh: 0.5,
    endKmh: 100.0,
    distanceMeters: 0.0,
    timeoutMs: 30_000,
  },
  SIXTY_160: {
    id: 'SIXTY_160',
    label: '60–160 km/h',
    kind: 'ROLLING_SPEED',
    displayStartKmh: 60.0,
    startThresholdKmh: 60.0,
    endKmh: 160.0,
    distanceMeters: 0.0,
    timeoutMs: 40_000,
  },
  HUNDRED_200: {
    id: 'HUNDRED_200',
    label: '100–200 km/h',
    kind: 'ROLLING_SPEED',
    displayStartKmh: 100.0,
    startThresholdKmh: 100.0,
    endKmh: 200.0,
    distanceMeters: 0.0,
    timeoutMs: 50_000,
  },
  ZERO_200: {
    id: 'ZERO_200',
    label: '0–200 km/h',
    kind: 'STATIONARY_SPEED',
    displayStartKmh: 0.0,
    startThresholdKmh: 0.5,
    endKmh: 200.0,
    distanceMeters: 0.0,
    timeoutMs: 60_000,
  },
  ZERO_400M: {
    id: 'ZERO_400M',
    label: '0–400 m',
    kind: 'STATIONARY_DISTANCE',
    displayStartKmh: 0.0,
    startThresholdKmh: 0.5,
    endKmh: 0.0,
    distanceMeters: 400.0,
    timeoutMs: 60_000,
  },
};

export function isStationaryMode(mode: TestModeSpec): boolean {
  return mode.kind === 'STATIONARY_SPEED' || mode.kind === 'STATIONARY_DISTANCE';
}

export function isRollingMode(mode: TestModeSpec): boolean {
  return mode.kind === 'ROLLING_SPEED';
}

export function isDistanceMode(mode: TestModeSpec): boolean {
  return mode.kind === 'STATIONARY_DISTANCE';
}

export function hasSegmentsMode(mode: TestModeSpec): boolean {
  return mode.kind === 'STATIONARY_SPEED' || mode.kind === 'ROLLING_SPEED';
}

export interface GnssFix {
  /** Monotonic timestamp in milliseconds (e.g. performance.now()), shared with sensors. */
  elapsedMs: number;
  wallMillis: number;
  speedMps: number;
  accuracyM: number;
  speedAccuracyMps: number;
  latitude: number;
  longitude: number;
}

export function gnssFixSpeedKmh(fix: GnssFix): number {
  return fix.speedMps * 3.6;
}

export interface TestSample {
  /** Relative ms to t0; negative values are pre-roll samples. */
  tMs: number;
  wallMs: number;
  speedMps: number;
  accuracyM: number;
  speedAccuracyMps: number;
  latitude: number;
  longitude: number;
}

export function testSampleSpeedKmh(sample: TestSample): number {
  return sample.speedMps * 3.6;
}

export type SegmentStatus = 'OK' | 'LOW' | 'INSUFFICIENT' | 'INVALID';

export interface SegmentResult {
  index: number;
  lowerKmh: number;
  upperKmh: number;
  durationMs: number | null;
  avgG: number | null;
  status: SegmentStatus;
  note: string;
}

export function segmentLabel(seg: SegmentResult): string {
  if (seg.index === 0 && Math.abs(seg.lowerKmh - 0.5) < 1e-6) return '0–10';
  return `${Math.round(seg.lowerKmh)}–${Math.round(seg.upperKmh)}`;
}

export type TestQuality =
  | 'GOOD'
  | 'FAIR'
  | 'POOR'
  | 'INSUFFICIENT'
  | 'INTERRUPTED'
  | 'ABORTED';

export interface TestRecord {
  id: number;
  startedAtMs: number;
  endedAtMs: number;
  createdAtMs: number;
  durationMs: number;
  totalG: number;
  startSpeedKmh: number;
  endSpeedKmh: number;
  mode: TestModeId;
  forcedStart: boolean;
  assistEnabled: boolean;
  assistTriggered: boolean;
  assistValidated: boolean;
  assistLeadMs: number;
  assistRejected: number;
  valid: boolean;
  quality: TestQuality;
  reason: string;
  gpsRateHz: number;
  sampleCount: number;
  samples: TestSample[];
  segments: SegmentResult[];
}
