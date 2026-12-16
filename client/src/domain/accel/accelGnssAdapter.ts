import { haversineM } from '../coordUtil';
import { LocationQuality } from '../locationQuality';
import type { GpsSample } from '../models';
import type { GnssFix } from './models';
import type { SessionState } from './zeroHundredSession';

/**
 * Maximum implied displacement speed (m/s) allowed when synthesizing a stationary
 * 0 m/s fix for iOS Safari's `coords.speed === null` at rest. Absorbs typical 1-2 m
 * GNSS jitter while blocking a moving car with missing `speed` from falsely arming.
 */
const NULL_SPEED_STANDSTILL_MAX_MPS = 2.5;

export interface AccelPreviousFix {
  elapsedMs: number;
  latitude: number;
  longitude: number;
}

/**
 * Converts a Web Geolocation `GpsSample` into a `GnssFix` for `ZeroHundredSession`.
 *
 * - During active runs (`RUNNING` / `FINISH_PENDING`), strictly requires real `hasSpeed`
 *   and `LocationQuality.canShowSpeed`.
 * - While waiting at standstill (`WAITING_STANDSTILL` / `WAITING_LAUNCH`), iOS Safari often
 *   reports `coords.speed === null` when stationary. When fix quality is `GOOD` and fresh
 *   (`canFeedRoadData`) and position displacement since the prior fix is consistent with
 *   rest, emits a `0 m/s` stationary fix so 0-100 can arm cleanly on iPhone Safari.
 */
export function resolveAccelGnssFix(params: {
  sample: GpsSample;
  sessionState: SessionState;
  nowElapsedMs: number;
  nowWallMs: number;
  previousFix: AccelPreviousFix | null;
}): GnssFix | null {
  const { sample, sessionState, nowElapsedMs, nowWallMs, previousFix } = params;
  if (!sample.hasFix) return null;
  const elapsedMs = sample.elapsedMs ?? 0;
  if (elapsedMs <= 0) return null;

  if (sample.hasSpeed) {
    if (!LocationQuality.canShowSpeed(sample, nowElapsedMs, nowWallMs)) {
      return null;
    }
    return {
      elapsedMs,
      wallMillis: sample.timestampMs || nowWallMs,
      speedMps: sample.speedMps,
      accuracyM: sample.hasAccuracy ? sample.accuracyM : Number.NaN,
      speedAccuracyMps: sample.hasSpeedAccuracy
        ? (sample.speedAccuracyMps ?? Number.NaN)
        : Number.NaN,
      latitude: sample.latitude,
      longitude: sample.longitude,
    };
  }

  // Synthesize stationary 0 m/s ONLY while waiting for standstill/launch, never mid-run
  if (sessionState !== 'WAITING_STANDSTILL' && sessionState !== 'WAITING_LAUNCH') {
    return null;
  }
  if (!LocationQuality.canFeedRoadData(sample, nowElapsedMs, nowWallMs)) {
    return null;
  }

  if (previousFix && elapsedMs > previousFix.elapsedMs) {
    const dtS = (elapsedMs - previousFix.elapsedMs) / 1000.0;
    if (dtS > 0 && dtS <= 10.0) {
      const distM = haversineM(
        previousFix.latitude,
        previousFix.longitude,
        sample.latitude,
        sample.longitude,
      );
      if (distM / dtS > NULL_SPEED_STANDSTILL_MAX_MPS) {
        return null;
      }
    }
  }

  return {
    elapsedMs,
    wallMillis: sample.timestampMs || nowWallMs,
    speedMps: 0.0,
    accuracyM: sample.hasAccuracy ? sample.accuracyM : Number.NaN,
    speedAccuracyMps: Number.NaN,
    latitude: sample.latitude,
    longitude: sample.longitude,
  };
}
