import { haversineM } from './coordUtil';
import type { CruiseLaneSegment, Lane } from './models';
import { angleDiffDeg, bearingDegBetween } from './passedCameraTracker';

export const CRUISE_LANE_DISPLAY_RANGE_M = Number.POSITIVE_INFINITY;
export const CRUISE_LANE_SEGMENT_MAX_AGE_MS = 150_000;
export const CRUISE_LANE_MIN_MOVING_SPEED_MPS = 1.5;
export const CRUISE_LANE_BEHIND_MIN_DIST_M = 20.0;
export const CRUISE_LANE_BEHIND_MIN_ANGLE_DEG = 110.0;
export const CRUISE_LANE_TURN_OFF_MIN_DIST_M = 20.0;
export const CRUISE_LANE_TURN_OFF_MIN_ANGLE_DEG = 65.0;
export const CRUISE_LANE_SAME_ROAD_MAX_BEARING_DIFF_DEG = 40.0;
export const CRUISE_LANE_SAME_ROAD_HOLD_MAX_MS = 90_000;
export const CRUISE_LANE_APPROACH_MIN_SPAN_M = 15.0;

interface TrackedSegment {
  segment: CruiseLaneSegment;
  evicted: boolean;
}

export interface CruiseLaneGpsState {
  nowMs: number;
  carLatGcj02: number;
  carLngGcj02: number;
  speedMps: number;
  hasSpeed: boolean;
  bearingDeg: number;
  hasBearing: boolean;
}

function stopLineAnchor(seg: CruiseLaneSegment): { lat: number; lng: number } | null {
  if (seg.hideLat !== null && seg.hideLng !== null) {
    return { lat: seg.hideLat, lng: seg.hideLng };
  }
  if (seg.guideLat !== null && seg.guideLng !== null) {
    return { lat: seg.guideLat, lng: seg.guideLng };
  }
  if (seg.showLat !== null && seg.showLng !== null) {
    return { lat: seg.showLat, lng: seg.showLng };
  }
  return null;
}

function segmentDistanceM(
  seg: CruiseLaneSegment,
  carLatGcj02: number,
  carLngGcj02: number,
): { distM: number; anchor: { lat: number; lng: number } | null } {
  const anchor = stopLineAnchor(seg);
  if (!anchor) {
    return { distM: seg.fallbackDistM, anchor: null };
  }
  return {
    distM: haversineM(carLatGcj02, carLngGcj02, anchor.lat, anchor.lng),
    anchor,
  };
}

/**
 * Pure one-shot selector used by static mappers (e.g., initial road mapping before tracker runs).
 * CE-023: defaults to `maxRangeM = Infinity` so upcoming intersection lanes are visible ahead of 500 m.
 */
export function selectImmediateCruiseLanes(
  segments: CruiseLaneSegment[],
  carLatGcj02: number,
  carLngGcj02: number,
  maxRangeM: number = CRUISE_LANE_DISPLAY_RANGE_M,
): Lane[] {
  let bestDist = Number.POSITIVE_INFINITY;
  let bestLanes: Lane[] = [];
  for (const seg of segments) {
    if (seg.lanes.length === 0) continue;
    const { distM } = segmentDistanceM(seg, carLatGcj02, carLngGcj02);
    if (distM <= maxRangeM && distM < bestDist) {
      bestDist = distM;
      bestLanes = seg.lanes;
    }
  }
  return bestLanes;
}

/**
 * 1:1 port of Android v3.2.10 CruiseLaneTracker.kt (CE-023):
 * - Caches all intersection lane segments returned along the predicted HTTP cruise route;
 * - Advances 1 Hz locally by distance to each intersection's stop line without a 500 m gate
 *   (`maxRangeM = Infinity`) so upcoming lanes show early with zero flicker across 500 m;
 * - Protects against stale cache with `SEGMENT_MAX_AGE_MS = 150 s` (longer than the 60 s HTTP
 *   refresh cadence and normal red-light waits, while clearing dropped-network residue);
 * - Immediately evicts passed intersections (stop line > 20 m behind at >= 110 deg) or
 *   turned-off intersections (heading deviates >= 65 deg from `approachBearingDeg ?? cachedRoadBearingDeg`
 *   at > 20 m) while moving (>= 1.5 m/s with valid bearing);
 * - Never runs bearing/behind eviction while stationary/creeping (< 1.5 m/s, e.g., red light);
 * - Holds valid ahead segments across a transient empty refresh on the same straight road
 *   (bearing diff < 40 deg, <= 90 s, aligned with the 60 s CE-024 refresh cadence).
 */
export class CruiseLaneTracker {
  private readonly maxRangeM: number;
  private readonly segmentMaxAgeMs: number;
  private readonly sameRoadHoldMaxMs: number;

  private entries: TrackedSegment[] = [];
  private cachedAtMs = 0;
  private cachedRoadBearingDeg: number | null = null;
  private holdingEmptyRefresh = false;

  constructor(options?: {
    maxRangeM?: number;
    segmentMaxAgeMs?: number;
    sameRoadHoldMaxMs?: number;
  }) {
    this.maxRangeM = options?.maxRangeM ?? CRUISE_LANE_DISPLAY_RANGE_M;
    this.segmentMaxAgeMs = options?.segmentMaxAgeMs ?? CRUISE_LANE_SEGMENT_MAX_AGE_MS;
    this.sameRoadHoldMaxMs = options?.sameRoadHoldMaxMs ?? CRUISE_LANE_SAME_ROAD_HOLD_MAX_MS;
  }

  reset(): void {
    this.entries = [];
    this.cachedAtMs = 0;
    this.cachedRoadBearingDeg = null;
    this.holdingEmptyRefresh = false;
  }

  onRefresh(segments: CruiseLaneSegment[], state: CruiseLaneGpsState): void {
    if (segments.length > 0) {
      this.entries = segments
        .filter((segment) => segment.lanes.length > 0)
        .map((segment) => ({ segment, evicted: false }));
      this.cachedAtMs = state.nowMs;
      this.holdingEmptyRefresh = false;
      if (state.hasSpeed && state.speedMps >= CRUISE_LANE_MIN_MOVING_SPEED_MPS && state.hasBearing) {
        this.cachedRoadBearingDeg = state.bearingDeg;
      } else {
        this.cachedRoadBearingDeg = null;
      }
      return;
    }

    // Transient empty lane_info response: keep cached segments only when still on the same straight road
    if (this.canHoldSameRoad(state)) {
      this.holdingEmptyRefresh = true;
      return;
    }
    this.reset();
  }

  resolveLanes(state: CruiseLaneGpsState): Lane[] {
    if (this.entries.length === 0) return [];
    if (state.nowMs - this.cachedAtMs > this.segmentMaxAgeMs) {
      this.reset();
      return [];
    }
    if (this.holdingEmptyRefresh && !this.canHoldSameRoad(state)) {
      this.reset();
      return [];
    }

    const movingWithBearing =
      state.hasSpeed && state.speedMps >= CRUISE_LANE_MIN_MOVING_SPEED_MPS && state.hasBearing;

    let bestDist = Number.POSITIVE_INFINITY;
    let bestLanes: Lane[] = [];

    for (const entry of this.entries) {
      if (entry.evicted) continue;
      const seg = entry.segment;
      const { distM, anchor } = segmentDistanceM(seg, state.carLatGcj02, state.carLngGcj02);

      if (movingWithBearing && anchor) {
        if (distM > CRUISE_LANE_BEHIND_MIN_DIST_M) {
          const bearingToStop = bearingDegBetween(
            state.carLatGcj02,
            state.carLngGcj02,
            anchor.lat,
            anchor.lng,
          );
          if (angleDiffDeg(state.bearingDeg, bearingToStop) >= CRUISE_LANE_BEHIND_MIN_ANGLE_DEG) {
            entry.evicted = true;
            continue;
          }
        }

        const referenceBearing = seg.approachBearingDeg ?? this.cachedRoadBearingDeg;
        if (referenceBearing !== null && distM > CRUISE_LANE_TURN_OFF_MIN_DIST_M) {
          if (
            angleDiffDeg(state.bearingDeg, referenceBearing) >=
            CRUISE_LANE_TURN_OFF_MIN_ANGLE_DEG
          ) {
            entry.evicted = true;
            continue;
          }
        }
      }

      if (distM <= this.maxRangeM && distM < bestDist) {
        bestDist = distM;
        bestLanes = seg.lanes;
      }
    }

    return bestLanes;
  }

  private canHoldSameRoad(state: CruiseLaneGpsState): boolean {
    if (this.entries.length === 0) return false;
    if (state.nowMs - this.cachedAtMs > this.sameRoadHoldMaxMs) return false;

    const movingWithBearing =
      state.hasSpeed && state.speedMps >= CRUISE_LANE_MIN_MOVING_SPEED_MPS && state.hasBearing;
    if (movingWithBearing && this.cachedRoadBearingDeg !== null) {
      if (
        angleDiffDeg(state.bearingDeg, this.cachedRoadBearingDeg) >=
        CRUISE_LANE_SAME_ROAD_MAX_BEARING_DIFF_DEG
      ) {
        return false;
      }
    }

    // Must still have at least one non-evicted segment whose stop line is ahead within display range
    for (const entry of this.entries) {
      if (entry.evicted) continue;
      const { distM, anchor } = segmentDistanceM(
        entry.segment,
        state.carLatGcj02,
        state.carLngGcj02,
      );
      if (distM > this.maxRangeM) continue;
      if (movingWithBearing && anchor && distM > CRUISE_LANE_BEHIND_MIN_DIST_M) {
        const bearingToStop = bearingDegBetween(
          state.carLatGcj02,
          state.carLngGcj02,
          anchor.lat,
          anchor.lng,
        );
        if (angleDiffDeg(state.bearingDeg, bearingToStop) >= CRUISE_LANE_BEHIND_MIN_ANGLE_DEG) {
          continue;
        }
      }
      const referenceBearing = entry.segment.approachBearingDeg ?? this.cachedRoadBearingDeg;
      if (
        movingWithBearing &&
        referenceBearing !== null &&
        distM > CRUISE_LANE_TURN_OFF_MIN_DIST_M &&
        angleDiffDeg(state.bearingDeg, referenceBearing) >= CRUISE_LANE_TURN_OFF_MIN_ANGLE_DEG
      ) {
        continue;
      }
      return true;
    }
    return false;
  }
}
