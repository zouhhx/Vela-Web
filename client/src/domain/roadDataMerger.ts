import {
  type ConnectionStatus,
  type RoadData,
  createEmptyIntervalSnapshot,
  isSpeedEnforcement,
} from './models';

/**
 * 1:1 port of Android RoadDataMerger (MergedBaiduProvider.kt).
 * An invalid source must never lend its speedLimit, cameras, or timestamp to a valid source.
 */
export const RoadDataMerger = {
  merge(horizon: RoadData, http: RoadData): RoadData {
    const horizonUsable = horizon.isValid;
    const httpUsable = http.isValid;

    const horizonLimit = horizonUsable ? horizon.speedLimit : null;
    const httpLimit = httpUsable ? http.speedLimit : null;

    const hasHorizonSpeedCameras =
      horizonUsable && horizon.cameras.some((c) => isSpeedEnforcement(c.type));
    const cameraSource = hasHorizonSpeedCameras ? horizon : httpUsable ? http : null;

    const horizonInterval =
      horizonUsable && horizon.interval.phase !== 'NONE' ? horizon : null;
    const intervalSource = horizonInterval ?? (httpUsable ? http : null);

    const laneSource =
      horizonUsable && horizon.lanes.length > 0 ? horizon : httpUsable ? http : null;

    const lightSource =
      horizonUsable && horizon.trafficLight !== null
        ? horizon
        : httpUsable && http.trafficLight !== null
          ? http
          : null;

    const identitySource = horizonUsable ? horizon : httpUsable ? http : null;

    let timestampMs: number;
    if (horizonUsable && httpUsable) {
      timestampMs = Math.max(horizon.timestampMs, http.timestampMs);
    } else if (horizonUsable) {
      timestampMs = horizon.timestampMs;
    } else if (httpUsable) {
      timestampMs = http.timestampMs;
    } else {
      timestampMs = Math.max(horizon.timestampMs, http.timestampMs);
    }

    let confidence: number;
    if (horizonUsable && httpUsable) {
      confidence = Math.max(horizon.confidence, http.confidence);
    } else if (horizonUsable) {
      confidence = horizon.confidence;
    } else if (httpUsable) {
      confidence = http.confidence;
    } else {
      confidence = Math.max(horizon.confidence, http.confidence);
    }

    return {
      roadId: identitySource?.roadId ?? null,
      pathId: identitySource?.pathId ?? null,
      roadName: identitySource?.roadName ?? null,
      // Road and camera limits are separate objects; never fill road limit with a camera limit.
      speedLimit: horizonLimit ?? httpLimit,
      speedLimitType:
        horizonLimit !== null
          ? horizon.speedLimitType
          : httpLimit !== null
            ? http.speedLimitType
            : null,
      cameraSpeedLimit: cameraSource?.cameraSpeedLimit ?? null,
      cameras: cameraSource?.cameras ?? [],
      lanes: laneSource?.lanes ?? [],
      laneSegments: laneSource?.laneSegments ?? [],
      trafficLight: lightSource?.trafficLight ?? null,
      cameraAhead: cameraSource?.cameraAhead ?? false,
      cameraType: cameraSource?.cameraType ?? 'OTHER',
      distanceToCameraM: cameraSource?.distanceToCameraM ?? 0.0,
      interval: intervalSource?.interval ?? createEmptyIntervalSnapshot(),
      intervalSpeedLimit: intervalSource?.intervalSpeedLimit ?? null,
      confidence,
      dataVersion: identitySource?.dataVersion ?? null,
      timestampMs,
      isValid: horizonUsable || httpUsable,
    };
  },

  connectionStatus(a: ConnectionStatus, b: ConnectionStatus): ConnectionStatus {
    if (a === 'ONLINE' || b === 'ONLINE') return 'ONLINE';
    if (a === 'CONNECTING' || b === 'CONNECTING') return 'CONNECTING';
    return 'OFFLINE';
  },
} as const;
