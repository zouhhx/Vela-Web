import { toDegrees, toRadians } from './coordUtil';
import { type CameraInfo, isSpeedEnforcement } from './models';

interface Observation {
  minDistanceM: number;
  lastDistanceM: number;
  behindTicks: number;
  evicted: boolean;
}

const INTERVAL_START_RAW = 5;
const INTERVAL_END_RAW = 9;

const MIN_MOVING_SPEED_MPS = 1.5;
const PASS_CLOSE_RADIUS_M = 50.0;
const PASS_RECEDE_DELTA_M = 25.0;
const PASS_CLOSE_MIN_ANGLE_DEG = 95.0;

const REAR_CONE_MIN_SPEED_MPS = 2.5;
const REAR_CONE_MIN_ANGLE_DEG = 125.0;
const REAR_CONE_MIN_STEP_M = 2.0;
const REAR_CONE_CONFIRM_TICKS = 2;
const REAR_CONE_MAX_MIN_DIST_M = 120.0;
const REAR_CONE_RECEDE_DELTA_M = 20.0;

export function cameraKey(cam: CameraInfo): string {
  return (
    `${cam.rawType}|${cam.linkId ?? ''}|${Math.trunc(cam.offsetM)}|` +
    `${Math.trunc(cam.latitude * 1e5)}|${Math.trunc(cam.longitude * 1e5)}`
  );
}

export function bearingDegBetween(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const dLambda = toRadians(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDegrees(Math.atan2(y, x)) + 360.0) % 360.0;
}

export function angleDiffDeg(a: number, b: number): number {
  return Math.abs((((a - b) % 360.0) + 540.0) % 360.0 - 180.0);
}

/**
 * 1:1 port of Android PassedCameraTracker.kt:
 * Conservative dual-path local eviction for passed HTTP-cruise point cameras.
 * Never evicts interval endpoints (rawType 5/9) or while stationary/creeping (< 1.5 m/s).
 */
export class PassedCameraTracker {
  private readonly observations = new Map<string, Observation>();

  reset(): void {
    this.observations.clear();
  }

  onRefresh(cameras: CameraInfo[]): void {
    if (this.observations.size === 0) return;
    const present = new Set(cameras.map(cameraKey));
    for (const key of this.observations.keys()) {
      if (!present.has(key)) {
        this.observations.delete(key);
      }
    }
  }

  filterActive(params: {
    cameras: CameraInfo[];
    carLatGcj02: number;
    carLngGcj02: number;
    speedMps: number;
    hasSpeed: boolean;
    bearingDeg: number;
    hasBearing: boolean;
  }): CameraInfo[] {
    const { cameras, carLatGcj02, carLngGcj02, speedMps, hasSpeed, bearingDeg, hasBearing } =
      params;
    if (cameras.length === 0) return cameras;

    const moving = hasSpeed && speedMps >= MIN_MOVING_SPEED_MPS;
    return cameras.filter((cam) => {
      if (!this.isEvictable(cam)) return true;

      const key = cameraKey(cam);
      const dist = Math.max(0.0, cam.distanceM);
      let obs = this.observations.get(key);
      if (!obs) {
        obs = {
          minDistanceM: dist,
          lastDistanceM: dist,
          behindTicks: 0,
          evicted: false,
        };
        this.observations.set(key, obs);
      }
      if (obs.evicted) return false;

      const prevDist = obs.lastDistanceM;
      if (dist < obs.minDistanceM) {
        obs.minDistanceM = dist;
      }
      obs.lastDistanceM = dist;

      if (!moving) {
        obs.behindTicks = 0;
        return true;
      }

      const angleDiff = hasBearing
        ? angleDiffDeg(
            bearingDeg,
            bearingDegBetween(carLatGcj02, carLngGcj02, cam.latitude, cam.longitude),
          )
        : null;

      // Path A: passed close by and now clearly receding (and not dead-ahead).
      const passedCloseBy =
        obs.minDistanceM <= PASS_CLOSE_RADIUS_M &&
        dist >= obs.minDistanceM + PASS_RECEDE_DELTA_M &&
        (angleDiff === null || angleDiff >= PASS_CLOSE_MIN_ANGLE_DEG);

      // Path B: clearly in rear cone and receding across >= 2 consecutive moving ticks.
      const recedingInRearCone =
        angleDiff !== null &&
        speedMps >= REAR_CONE_MIN_SPEED_MPS &&
        angleDiff >= REAR_CONE_MIN_ANGLE_DEG &&
        dist > prevDist + REAR_CONE_MIN_STEP_M;
      if (recedingInRearCone) {
        obs.behindTicks += 1;
      } else {
        obs.behindTicks = 0;
      }
      const passedRearCone =
        obs.behindTicks >= REAR_CONE_CONFIRM_TICKS &&
        obs.minDistanceM <= REAR_CONE_MAX_MIN_DIST_M &&
        dist >= obs.minDistanceM + REAR_CONE_RECEDE_DELTA_M;

      if (passedCloseBy || passedRearCone) {
        obs.evicted = true;
        return false;
      }
      return true;
    });
  }

  private isEvictable(cam: CameraInfo): boolean {
    if (cam.rawType === INTERVAL_START_RAW || cam.rawType === INTERVAL_END_RAW) return false;
    if (cam.latitude === 0.0 && cam.longitude === 0.0) return false;
    return isSpeedEnforcement(cam.type);
  }
}
