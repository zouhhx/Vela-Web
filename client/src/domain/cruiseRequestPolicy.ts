import { haversineM } from './coordUtil';
import { type GpsSample, gpsSpeedKmh } from './models';

export interface CruiseRequestDecision {
  request: boolean;
  detection: boolean;
  reason: 'due' | 'quota' | 'interval' | 'stationary';
}

export interface CruiseRequestPolicyOptions {
  movingSpeedKmh?: number;
  movingIntervalMs?: number;
  stationaryIntervalMs?: number;
  movementThresholdM?: number;
  quotaBackoffMs?: number;
}

/**
 * 1:1 port of Android CruiseRequestPolicy.kt:
 * - first request of a session: allow immediately
 * - moving (>= 5 km/h): at most one request per 30 s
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

  private first = true;
  private lastRequestAt = 0;
  private lastRequestLat: number | null = null;
  private lastRequestLng: number | null = null;
  private lastSuccessAt = 0;
  private quotaBlockedUntil = 0;

  constructor(options: CruiseRequestPolicyOptions = {}) {
    this.movingSpeedKmh = options.movingSpeedKmh ?? 5.0;
    this.movingIntervalMs = options.movingIntervalMs ?? 30_000;
    this.stationaryIntervalMs = options.stationaryIntervalMs ?? 30_000;
    this.movementThresholdM = options.movementThresholdM ?? 25.0;
    this.quotaBackoffMs = options.quotaBackoffMs ?? 15 * 60_000;
  }

  /** New cruise session: allow the first request immediately, keep any quota block. */
  resetSession(): void {
    this.first = true;
    this.lastRequestAt = 0;
    this.lastRequestLat = null;
    this.lastRequestLng = null;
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

    let due: boolean;
    if (this.first) {
      due = true;
    } else if (moving) {
      due = nowMs - this.lastRequestAt >= this.movingIntervalMs;
    } else if (distance >= this.movementThresholdM) {
      due = nowMs - this.lastRequestAt >= this.movingIntervalMs;
    } else if (!hasValidRoadData) {
      due = nowMs - this.lastRequestAt >= this.stationaryIntervalMs;
    } else {
      due = false;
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
    const detection = this.lastSuccessAt === 0 || nowMs - this.lastSuccessAt > 60_000;
    return { request: true, detection, reason: 'due' };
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
