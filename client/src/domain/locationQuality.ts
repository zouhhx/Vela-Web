import {
  type GpsSample,
  type LocationStatus,
  type LocationTier,
  gpsHasPosition,
} from './models';

const MAP_MAX_AGE_MS = 120_000;
const DATA_MAX_AGE_MS = 5_000;
const SPEED_MAX_AGE_MS = 3_000;
const WEB_GOOD_ACCURACY_M = 25;
const SPEED_ACCURACY_LIMIT_MPS = 2.5;
const MIN_SPEED_SATELLITES = 4;
const HOLD_MS = 2_500;

/**
 * Location usability rules adapted for Web Geolocation (iOS Safari / PWA),
 * keeping the same 3-tier semantics and freshness windows as Android v3.1.1.
 *
 * Web Geolocation does not expose satellite count or GPS/NETWORK provider type,
 * so GOOD defaults to accuracy <= 25 m (see OPEN_QUESTIONS.md WQ-02) and speed
 * display additionally requires a finite non-negative speed value.
 */
export const LocationQuality = {
  MAP_MAX_AGE_MS,
  DATA_MAX_AGE_MS,
  SPEED_MAX_AGE_MS,
  /** Initial Web Geolocation GOOD threshold (pending real-car calibration, WQ-02). */
  WEB_GOOD_ACCURACY_M,
  SPEED_ACCURACY_LIMIT_MPS,
  MIN_SPEED_SATELLITES,
  /** Anti-flicker hold duration (2.5 s) matching Android LocationRepository. */
  HOLD_MS,

  ageMs(sample: GpsSample, nowElapsedMs: number, nowWallMs: number): number {
    const sampleElapsed = sample.elapsedMs ?? 0;
    const hasElapsed = sampleElapsed > 0 && nowElapsedMs > 0;
    const elapsedAge = hasElapsed ? Math.max(0, nowElapsedMs - sampleElapsed) : Number.POSITIVE_INFINITY;
    const hasWall = sample.timestampMs > 0 && nowWallMs > 0;
    const wallAge = hasWall ? Math.max(0, nowWallMs - sample.timestampMs) : Number.POSITIVE_INFINITY;

    if (hasElapsed && hasWall) {
      // Combine fix acquisition wall-clock age with monotonic receipt age so cached/late
      // iOS Safari fixes are rejected immediately while backwards wall jumps stay monotonic.
      return Math.max(elapsedAge, wallAge);
    }
    if (hasWall) return wallAge;
    if (hasElapsed) return elapsedAge;
    return Number.POSITIVE_INFINITY;
  },

  accuracyOf(sample: GpsSample): number | null {
    return Number.isFinite(sample.accuracyM) && sample.accuracyM > 0 ? sample.accuracyM : null;
  },

  tierOf(
    sample: GpsSample,
    nowElapsedMs: number,
    nowWallMs: number,
    goodAccuracyM: number = WEB_GOOD_ACCURACY_M,
  ): LocationTier {
    if (!gpsHasPosition(sample)) return 'NONE';
    if (LocationQuality.ageMs(sample, nowElapsedMs, nowWallMs) > MAP_MAX_AGE_MS) {
      return 'NONE';
    }
    if (sample.isMock) return 'APPROXIMATE';
    if (sample.isCachedSeed) return 'APPROXIMATE';
    if (sample.source === 'NETWORK') return 'APPROXIMATE';
    const accuracy = LocationQuality.accuracyOf(sample);
    if (accuracy === null) return 'APPROXIMATE';
    return accuracy > goodAccuracyM ? 'APPROXIMATE' : 'GOOD';
  },

  canShowMap(
    sample: GpsSample,
    nowElapsedMs: number,
    nowWallMs: number,
    goodAccuracyM: number = WEB_GOOD_ACCURACY_M,
  ): boolean {
    return LocationQuality.tierOf(sample, nowElapsedMs, nowWallMs, goodAccuracyM) !== 'NONE';
  },

  canFeedRoadData(
    sample: GpsSample,
    nowElapsedMs: number,
    nowWallMs: number,
    goodAccuracyM: number = WEB_GOOD_ACCURACY_M,
  ): boolean {
    return (
      LocationQuality.tierOf(sample, nowElapsedMs, nowWallMs, goodAccuracyM) === 'GOOD' &&
      LocationQuality.ageMs(sample, nowElapsedMs, nowWallMs) <= DATA_MAX_AGE_MS
    );
  },

  canShowSpeed(
    sample: GpsSample,
    nowElapsedMs: number,
    nowWallMs: number,
    goodAccuracyM: number = WEB_GOOD_ACCURACY_M,
  ): boolean {
    if (LocationQuality.tierOf(sample, nowElapsedMs, nowWallMs, goodAccuracyM) !== 'GOOD') {
      return false;
    }
    if (!sample.hasSpeed || !Number.isFinite(sample.speedMps) || sample.speedMps < 0) {
      return false;
    }
    if (sample.hasSatelliteCount && (sample.satelliteCount ?? 0) < MIN_SPEED_SATELLITES) {
      return false;
    }
    if (LocationQuality.ageMs(sample, nowElapsedMs, nowWallMs) > SPEED_MAX_AGE_MS) {
      return false;
    }
    if (sample.hasSpeedAccuracy && Number.isFinite(sample.speedAccuracyMps)) {
      return (sample.speedAccuracyMps ?? Number.POSITIVE_INFINITY) <= SPEED_ACCURACY_LIMIT_MPS;
    }
    return true;
  },
} as const;

/**
 * 2.5 s anti-flicker hold for LocationStatus capabilities, matching Android LocationRepository.
 * Recovery is immediate; brief bridge/shadow drops stay true for HOLD_MS before hiding UI.
 */
export class LocationStatusTracker {
  private mapHoldUntilMs = 0;
  private dataHoldUntilMs = 0;
  private speedHoldUntilMs = 0;

  constructor(
    private readonly goodAccuracyM: number = LocationQuality.WEB_GOOD_ACCURACY_M,
    private readonly holdMs: number = LocationQuality.HOLD_MS,
  ) {}

  reset(): void {
    this.mapHoldUntilMs = 0;
    this.dataHoldUntilMs = 0;
    this.speedHoldUntilMs = 0;
  }

  evaluate(sample: GpsSample, nowElapsedMs: number, nowWallMs: number): LocationStatus {
    const rawMap = LocationQuality.canShowMap(sample, nowElapsedMs, nowWallMs, this.goodAccuracyM);
    const rawData = LocationQuality.canFeedRoadData(
      sample,
      nowElapsedMs,
      nowWallMs,
      this.goodAccuracyM,
    );
    const rawSpeed = LocationQuality.canShowSpeed(
      sample,
      nowElapsedMs,
      nowWallMs,
      this.goodAccuracyM,
    );

    this.mapHoldUntilMs = this.hold(this.mapHoldUntilMs, rawMap, nowElapsedMs);
    this.dataHoldUntilMs = this.hold(this.dataHoldUntilMs, rawData, nowElapsedMs);
    this.speedHoldUntilMs = this.hold(this.speedHoldUntilMs, rawSpeed, nowElapsedMs);

    const rawAcc = LocationQuality.accuracyOf(sample);
    const quantizedAcc = rawAcc !== null ? Math.round(rawAcc / 5) * 5 : null;

    return {
      tier: LocationQuality.tierOf(sample, nowElapsedMs, nowWallMs, this.goodAccuracyM),
      hasPosition: nowElapsedMs < this.mapHoldUntilMs,
      cruiseData: nowElapsedMs < this.dataHoldUntilMs,
      speed: nowElapsedMs < this.speedHoldUntilMs,
      ageMs: LocationQuality.ageMs(sample, nowElapsedMs, nowWallMs),
      accuracyM: quantizedAcc,
      source: sample.source ?? 'UNKNOWN',
    };
  }

  private hold(untilMs: number, raw: boolean, nowMs: number): number {
    if (raw) return nowMs + this.holdMs;
    if (untilMs > nowMs) return untilMs;
    return 0;
  }
}
