import { formatDistance } from './distanceFormat';
import { IntervalEngine } from './intervalEngine';
import {
  type CameraType,
  type GpsSample,
  type IntervalSnapshot,
  type Lane,
  type LocationStatus,
  type LocationTier,
  type OverSpeedState,
  type RoadData,
  type ServiceStatus,
  type TrafficLightInfo,
  createEmptyIntervalSnapshot,
  gpsSpeedKmh,
  intervalRemainingM,
} from './models';
import { classifyOverspeed } from './overspeedDetector';
import { filterSpeed } from './speedFilter';

/** Show the camera capsule / enable over-speed enforcement this far ahead. */
export const CAMERA_ALERT_RANGE_M = 800.0;

/** Switch INSIDE interval capsule label to "区间测速结束" within this remaining distance. */
export const INTERVAL_ENDING_THRESHOLD_M = 500.0;

export function intervalInsideLabel(remainingM: number): string {
  return remainingM <= INTERVAL_ENDING_THRESHOLD_M ? '区间测速结束' : '区间测速';
}

export type AppearanceMode = 'system' | 'light' | 'dark';

export interface WebCruiseSettings {
  thresholdPct: number;
  keepScreenOn: boolean;
  appearanceMode: AppearanceMode;
}

export const DEFAULT_WEB_CRUISE_SETTINGS: WebCruiseSettings = {
  thresholdPct: 10,
  keepScreenOn: true,
  appearanceMode: 'system',
};

export interface CruiseUiState {
  speedKmh: number;
  /** Informational road limit only; never participates in overspeed coloring/glow. */
  limit: number | null;
  overSpeed: OverSpeedState;
  cameraAhead: boolean;
  cameraType: CameraType;
  cameraDistText: string;
  cameraLabel: string;
  /** Limit of the active camera or interval section (never borrowed from road limit). */
  cameraLimit: number | null;
  lanes: Lane[];
  trafficLight: TrafficLightInfo | null;
  interval: IntervalSnapshot;
  /** Enforcement limit of the active interval section (distinct from road limit). */
  intervalLimit: number | null;
  intervalAvg: OverSpeedState;
  /** False when speed coverage < 70% inside interval section. */
  intervalAvgVisible: boolean;
  thresholdPct: number;
  keepScreenOn: boolean;
  appearanceMode: AppearanceMode;
  hasPosition: boolean;
  showCruiseData: boolean;
  showSpeed: boolean;
  locationTier: LocationTier;
  locationAccuracyM: number;
  latitude: number;
  longitude: number;
  serviceStatus: ServiceStatus;
}

/** True when home cruise severe visual warning (full-screen red edge glow) should be active. */
export function isCruiseSevereAlertActive(state: CruiseUiState): boolean {
  return (
    state.overSpeed === 'SEVERE' ||
    (state.intervalAvgVisible && state.intervalAvg === 'SEVERE')
  );
}

/**
 * 1:1 port of Android CruiseViewModel.kt buildCruiseUiState (v3.1.1).
 *
 * Strictly separates informational road speed limit (`limit`) from enforcement alerting
 * (`overSpeed`): road limit is display-only and never drives red/flash/edge glow.
 * Overspeed alerting relies solely on the active camera or interval section's own limit.
 */
export function buildCruiseUiState(params: {
  road: RoadData;
  gps: GpsSample;
  status: LocationStatus;
  settings: WebCruiseSettings;
  serviceStatus: ServiceStatus;
}): CruiseUiState {
  const { road, gps, status, settings, serviceStatus } = params;
  const roadUsable = status.cruiseData;
  const speed = status.speed ? filterSpeed(gpsSpeedKmh(gps)) : 0.0;
  const limit =
    status.cruiseData && road.speedLimit !== null && road.speedLimit > 0
      ? road.speedLimit
      : null;
  const th = settings.thresholdPct;
  const intervalPhase = status.cruiseData ? road.interval.phase : 'NONE';
  const inside = intervalPhase === 'INSIDE';
  const approaching = intervalPhase === 'APPROACH';
  const approachingNear = approaching && road.interval.distanceToStartM <= CAMERA_ALERT_RANGE_M;

  const intervalLimit =
    intervalPhase !== 'NONE' && road.intervalSpeedLimit !== null && road.intervalSpeedLimit > 0
      ? road.intervalSpeedLimit
      : null;

  const cameraNear =
    status.cruiseData && road.cameraAhead && road.distanceToCameraM <= CAMERA_ALERT_RANGE_M;
  const cameraAhead = (cameraNear || inside || approachingNear) && roadUsable;

  let displayCameraType: CameraType;
  let cameraLimit: number | null;
  let label: string;
  let distText: string;

  if (inside && roadUsable) {
    const remaining = intervalRemainingM(road.interval);
    displayCameraType = 'INTERVAL';
    cameraLimit = intervalLimit;
    label = intervalInsideLabel(remaining);
    distText = formatDistance(remaining);
  } else if (!cameraAhead) {
    displayCameraType = 'OTHER';
    cameraLimit = null;
    label = '';
    distText = '';
  } else if (approachingNear && (!cameraNear || road.cameraType === 'INTERVAL')) {
    displayCameraType = 'INTERVAL';
    cameraLimit = intervalLimit;
    label = '进入区间测速';
    distText = formatDistance(road.interval.distanceToStartM);
  } else {
    displayCameraType = road.cameraType;
    cameraLimit =
      road.cameraSpeedLimit !== null && road.cameraSpeedLimit > 0 ? road.cameraSpeedLimit : null;
    label = '测速拍照';
    distText = formatDistance(road.distanceToCameraM);
  }

  const over: OverSpeedState = !cameraAhead
    ? 'NORMAL'
    : classifyOverspeed(speed, cameraLimit, true, intervalPhase, th);

  const avg = IntervalEngine.averageState(road.interval.avgKmh, intervalLimit, th);
  const avgVisible = inside && IntervalEngine.hasReliableAverage(road.interval);

  return {
    speedKmh: Math.round(speed),
    limit,
    overSpeed: over,
    cameraAhead,
    cameraType: displayCameraType,
    cameraDistText: distText,
    cameraLabel: label,
    cameraLimit,
    lanes: roadUsable ? road.lanes : [],
    trafficLight: roadUsable ? road.trafficLight : null,
    interval: status.cruiseData ? road.interval : createEmptyIntervalSnapshot(),
    intervalLimit,
    intervalAvg: avg,
    intervalAvgVisible: avgVisible,
    thresholdPct: th,
    keepScreenOn: settings.keepScreenOn,
    appearanceMode: settings.appearanceMode,
    hasPosition: status.hasPosition,
    showCruiseData: status.cruiseData,
    showSpeed: status.speed,
    locationTier: status.tier,
    locationAccuracyM: status.accuracyM ?? 0,
    latitude: gps.latitude,
    longitude: gps.longitude,
    serviceStatus,
  };
}
