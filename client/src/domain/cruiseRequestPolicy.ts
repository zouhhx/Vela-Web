import { haversineM } from './coordUtil';
import { type GpsSample, gpsSpeedKmh } from './models';
import { angleDiffDeg } from './passedCameraTracker';

export interface CruiseRequestDecision {
  request: boolean;
  detection: boolean;
  reason: 'due' | 'turn' | 'quota' | 'interval' | 'stationary';
}

export interface CruiseRequestPolicyOptions {
  movingSpeedKmh?: number;
  movingIntervalMs?: number;
  stationaryIntervalMs?: number;
  movementThresholdM?: number;
  quotaBackoffMs?: number;
  turnRefreshMinIntervalMs?: number;
  turnRefreshMinDistanceM?: number;
  turnRefreshMinAngleDeg?: number;
}

/**
 * 1:1 port of Android CruiseRequestPolicy.kt (aligned with v3.2.6):
 * - first request of a session: allow immediately
 * - moving (>= 5 km/h): at most one request per 30 s, OR early refresh on turn
 *   (>= 8 s, >= 40 m, heading change >= 45 deg) to snap quickly onto the new road
 * - stationary with valid road result: no request until moved >= 25 m
 * - stationary without valid road result: retry at most every 30 s
 * - HTTP status 302 (daily quota): block for 15 minutes (preserved across resetSession)
 */
export class CruiseRequestPolicy {
  private readonly movingSpeedKmh: number;
  private readonly movingIntervalMs: number;
  private readonly stationaryIntervalMs: number;
  private readonly movementThresholdM: number;
  private readonly quotaBackoffMs: number;
  private readonly turnRefreshMinIntervalMs: number;
  private readonly turnRefreshMinDistanceM: number;
  private readonly turnRefreshMinAngleDeg: number;

  private first = true;
  private lastRequestAt = 0;
  private lastRequestLat: number | null = null;
  private lastRequestLng: number | null = null;
  private lastRequestBearingDeg: number | null = null;
  private lastSuccessAt = 0;
  private quotaBlockedUntil = 0;

  constructor(options: CruiseRequestPolicyOptions = {}) {
    this.movingSpeedKmh = options.movingSpeedKmh ?? 5.0;
    this.movingIntervalMs = options.movingIntervalMs ?? 30_000;
    this.stationaryIntervalMs = options.stationaryIntervalMs ?? 30_000;
    this.movementThresholdM = options.movementThresholdM ?? 25.0;
    this.quotaBackoffMs = options.quotaBackoffMs ?? 15 * 60_000;
    this.turnRefreshMinIntervalMs = options.turnRefreshMinIntervalMs ?? 8_000;
    this.turnRefreshMinDistanceM = options.turnRefreshMinDistanceM ?? 40.0;
    this.turnRefreshMinAngleDeg = options.turnRefreshMinAngleDeg ?? 45.0;
  }

  /** New cruise session: allow the first request immediately, keep any quota block. */
  resetSession(): void {
    this.first = true;
    this.lastRequestAt = 0;
    this.lastRequestLat = null;
    this.lastRequestLng = null;
    this.lastRequestBearingDeg = null;
    this.lastSuccessAt = 0;
  }

  shouldRequest(
    nowMs: number,
    sample: GpsSample,
    hasValidRoadData: boolean,
  ): CruiseRequestDecision {
    if (nowMs < this.quotaBlockedUntil) {
      return { request: false, detection: false, reason: 'quota' };
    }
    const moving = gpsSpeedKmh(sample) >= this.movingSpeedKmh;
    const distance = this.distanceFromLastRequest(sample);
    const elapsedMs = nowMs - this.lastRequestAt;

    let due = false;
    let turnedEarly = false;
    if (this.first) {
      due = true;
    } else if (moving) {
      if (elapsedMs >= this.movingIntervalMs) {
        due = true;
      } else if (
        sample.hasBearing &&
        this.lastRequestBearingDeg !== null &&
        elapsedMs >= this.turnRefreshMinIntervalMs &&
        distance >= this.turnRefreshMinDistanceM &&
        angleDiffDeg(sample.bearingDeg, this.lastRequestBearingDeg) >= this.turnRefreshMinAngleDeg
      ) {
        due = true;
        turnedEarly = true;
      }
    } else if (distance >= this.movementThresholdM) {
      due = elapsedMs >= this.movingIntervalMs;
    } else if (!hasValidRoadData) {
      due = elapsedMs >= this.stationaryIntervalMs;
    }

    if (!due) {
      return {
        request: false,
        detection: false,
        reason: moving ? 'interval' : 'stationary',
      };
    }

    this.first = false;
    this.lastRequestAt = nowMs;
    this.lastRequestLat = sample.latitude;
    this.lastRequestLng = sample.longitude;
    this.lastRequestBearingDeg = sample.hasBearing ? sample.bearingDeg : null;
    const detection = this.lastSuccessAt === 0 || nowMs - this.lastSuccessAt > 60_000;
    return { request: true, detection, reason: turnedEarly ? 'turn' : 'due' };
  }

  /**
   * Feed the API status back. Returns true when this response tripped the quota block.
   */
  onResponse(nowMs: number, status: number): boolean {
    if (status === 302) {
      this.quotaBlockedUntil = nowMs + this.quotaBackoffMs;
      return true;
    }
    if (status === 0) {
      this.lastSuccessAt = nowMs;
    }
    return false;
  }

  quotaRemainingMs(nowMs: number): number {
    return Math.max(0, this.quotaBlockedUntil - nowMs);
  }

  private distanceFromLastRequest(sample: GpsSample): number {
    if (this.lastRequestLat === null || this.lastRequestLng === null) {
      return Number.POSITIVE_INFINITY;
    }
    return haversineM(this.lastRequestLat, this.lastRequestLng, sample.latitude, sample.longitude);
  }
}
