export type OverSpeedState = 'NORMAL' | 'OVER' | 'SEVERE' | 'UNKNOWN';

export type IntervalPhase = 'NONE' | 'APPROACH' | 'INSIDE';

export type ConnectionStatus = 'OFFLINE' | 'CONNECTING' | 'ONLINE';

export type CameraType = 'SPEED' | 'MOBILE' | 'INTERVAL' | 'OTHER';

export function isSpeedEnforcement(type: CameraType): boolean {
  return type !== 'OTHER';
}

/**
 * Baidu official camera type codes aligned with Android v3.1.1 Enums.kt.
 * Code 53 is "restriction/prohibition" (non-speed), explicitly excluded from SPEED.
 */
export function cameraTypeFromBaiduCode(code: number): CameraType {
  switch (code) {
    case 1:
    case 40:
    case 41:
    case 58:
      return 'SPEED';
    case 26:
      return 'MOBILE';
    case 5:
    case 9:
    case 54:
    case 55:
      return 'INTERVAL';
    default:
      return 'OTHER';
  }
}

export type LaneDirection =
  | 'EMPTY'
  | 'STRAIGHT'
  | 'LEFT'
  | 'RIGHT'
  | 'UTURN'
  | 'SLIGHT_LEFT'
  | 'SLIGHT_RIGHT'
  | 'BUS'
  | 'VARIABLE'
  | 'HOV'
  | 'TIDAL';

export function laneDirectionFromBaiduCode(code: number): LaneDirection {
  switch (code) {
    case 1:
      return 'STRAIGHT';
    case 2:
      return 'RIGHT';
    case 3:
      return 'UTURN';
    case 4:
      return 'LEFT';
    case 5:
      return 'BUS';
    case 6:
      return 'VARIABLE';
    case 7:
      return 'HOV';
    case 8:
      return 'TIDAL';
    default:
      return 'EMPTY';
  }
}

export interface Lane {
  directions: LaneDirection[];
  validityPeriod?: string | null;
}

export interface CruiseLaneSegment {
  lanes: Lane[];
  /** Start-display coordinate (GCJ-02), typically 100-150m before stop line. */
  showLat: number | null;
  showLng: number | null;
  /** Stop-line hide coordinate (GCJ-02, hide_distance_to_gdpt = 0). */
  hideLat: number | null;
  hideLng: number | null;
  /** Visual instruction anchor coordinate (GCJ-02). */
  guideLat: number | null;
  guideLng: number | null;
  /** Bearing from showPos -> stopPos when >= 15m apart; null otherwise. */
  approachBearingDeg: number | null;
  /** Fallback distance when coordinates are absent. */
  fallbackDistM: number;
}

export type LocationSource = 'GPS' | 'FUSED' | 'NETWORK' | 'UNKNOWN';

export type LocationTier = 'NONE' | 'APPROXIMATE' | 'GOOD';

export interface GpsSample {
  latitude: number;
  longitude: number;
  speedMps: number;
  bearingDeg: number;
  accuracyM: number;
  timestampMs: number;
  hasFix: boolean;
  speedAccuracyMps?: number;
  hasSpeedAccuracy?: boolean;
  hasAccuracy?: boolean;
  hasSpeed: boolean;
  hasBearing: boolean;
  source?: LocationSource;
  isMock?: boolean;
  /** True for fast <=120s system-cached seed fix used solely to render map early (never speed/cruise). */
  isCachedSeed?: boolean;
  /** Monotonic timestamp in ms (e.g. performance.now()); 0 when unknown. */
  elapsedMs?: number;
  satelliteCount?: number;
  hasSatelliteCount?: boolean;
  speedFromGnss?: boolean;
}

export function createEmptyGpsSample(): GpsSample {
  return {
    latitude: 0,
    longitude: 0,
    speedMps: 0,
    bearingDeg: 0,
    accuracyM: 0,
    timestampMs: 0,
    hasFix: false,
    hasAccuracy: false,
    hasSpeed: false,
    hasBearing: false,
    source: 'UNKNOWN',
    isMock: false,
    isCachedSeed: false,
    elapsedMs: 0,
  };
}

export function gpsSpeedKmh(sample: GpsSample): number {
  return sample.speedMps * 3.6;
}

export function gpsHasPosition(sample: GpsSample): boolean {
  return (
    sample.hasFix &&
    Number.isFinite(sample.latitude) &&
    sample.latitude >= -90 &&
    sample.latitude <= 90 &&
    Number.isFinite(sample.longitude) &&
    sample.longitude >= -180 &&
    sample.longitude <= 180 &&
    !(sample.latitude === 0 && sample.longitude === 0)
  );
}

export interface CameraInfo {
  type: CameraType;
  speedLimit: number | null;
  priority: number;
  latitude: number;
  longitude: number;
  linkId: string | null;
  offsetM: number;
  distanceM: number;
  /** Baidu raw type; needed to distinguish interval start (5) / end (9). */
  rawType: number;
}

export interface IntervalSnapshot {
  phase: IntervalPhase;
  distanceToStartM: number;
  traveledM: number;
  elapsedS: number;
  avgKmh: number;
  lengthM: number;
  /** Time inside the section for which a real speed sample existed. */
  validSpeedS: number;
}

export function createEmptyIntervalSnapshot(): IntervalSnapshot {
  return {
    phase: 'NONE',
    distanceToStartM: 0,
    traveledM: 0,
    elapsedS: 0,
    avgKmh: 0,
    lengthM: 0,
    validSpeedS: 0,
  };
}

export function intervalRemainingM(snapshot: IntervalSnapshot): number {
  return Math.max(0, snapshot.lengthM - snapshot.traveledM);
}

export function intervalSpeedCoverage(snapshot: IntervalSnapshot): number {
  if (snapshot.elapsedS <= 0) return 1.0;
  const ratio = snapshot.validSpeedS / snapshot.elapsedS;
  return Math.max(0, Math.min(1, ratio));
}

export type TrafficLightState =
  | 'RED'
  | 'YELLOW'
  | 'GREEN'
  | 'FLASHING_YELLOW'
  | 'OFF'
  | 'UNKNOWN';

export function trafficLightStateFromLampStatus(code: number): TrafficLightState {
  switch (code) {
    case 21:
      return 'RED';
    case 22:
      return 'YELLOW';
    case 23:
      return 'GREEN';
    case 24:
      return 'FLASHING_YELLOW';
    case 11:
      return 'OFF';
    default:
      return 'UNKNOWN';
  }
}

export type TrafficLightFlow = 'STRAIGHT' | 'LEFT' | 'RIGHT' | 'UTURN' | 'OTHER';

export function trafficLightFlowFromRoadFlow(code: string | null | undefined): TrafficLightFlow {
  switch (code?.trim()) {
    case '11':
    case '21':
    case '22':
    case '24':
      return 'STRAIGHT';
    case '12':
    case '23':
      return 'LEFT';
    case '13':
      return 'RIGHT';
    case '31':
      return 'UTURN';
    default:
      return 'OTHER';
  }
}

export interface TrafficLightPhase {
  state: TrafficLightState;
  countdownSec: number;
  periodSec: number;
}

export interface DirectionalTrafficLight {
  flow: TrafficLightFlow;
  phases: TrafficLightPhase[];
}

export interface TrafficLightInfo {
  distanceM: number;
  timestampMs: number;
  phases: TrafficLightPhase[];
  directions: DirectionalTrafficLight[];
}

export interface RoadData {
  roadId: string | null;
  pathId: string | null;
  roadName: string | null;
  /** Current road/link limit. Must never be filled with a camera's point limit. */
  speedLimit: number | null;
  speedLimitType: number | null;
  /** Limit of the selected nearest camera, independent of speedLimit. */
  cameraSpeedLimit: number | null;
  /** Limit of the interval section, used only for interval average judgement. */
  intervalSpeedLimit: number | null;
  cameras: CameraInfo[];
  lanes: Lane[];
  laneSegments?: CruiseLaneSegment[];
  trafficLight: TrafficLightInfo | null;
  cameraAhead: boolean;
  cameraType: CameraType;
  distanceToCameraM: number;
  interval: IntervalSnapshot;
  confidence: number;
  dataVersion: string | null;
  timestampMs: number;
  isValid: boolean;
}

export function createEmptyRoadData(): RoadData {
  return {
    roadId: null,
    pathId: null,
    roadName: null,
    speedLimit: null,
    speedLimitType: null,
    cameraSpeedLimit: null,
    intervalSpeedLimit: null,
    cameras: [],
    lanes: [],
    laneSegments: [],
    trafficLight: null,
    cameraAhead: false,
    cameraType: 'OTHER',
    distanceToCameraM: 0,
    interval: createEmptyIntervalSnapshot(),
    confidence: 0,
    dataVersion: null,
    timestampMs: 0,
    isValid: false,
  };
}

export type ServiceHealth =
  | 'UNCONFIGURED'
  | 'IDLE'
  | 'CONNECTING'
  | 'ACTIVE'
  | 'UNAVAILABLE'
  | 'EXPIRED'
  | 'QUOTA';

export interface ServiceStatus {
  horizon: ServiceHealth;
  lamp: ServiceHealth;
  cruise: ServiceHealth;
}

export function createDefaultServiceStatus(): ServiceStatus {
  return {
    horizon: 'UNCONFIGURED',
    lamp: 'UNCONFIGURED',
    cruise: 'UNCONFIGURED',
  };
}

export function serviceHealthLabel(health: ServiceHealth): string {
  switch (health) {
    case 'UNCONFIGURED':
      return '未配置';
    case 'IDLE':
      return '未连接';
    case 'CONNECTING':
      return '连接中';
    case 'ACTIVE':
      return '正常';
    case 'UNAVAILABLE':
      return '暂不可用';
    case 'EXPIRED':
      return '未开通或已过期';
    case 'QUOTA':
      return '配额已用尽';
  }
}

export interface LocationStatus {
  tier: LocationTier;
  hasPosition: boolean;
  cruiseData: boolean;
  speed: boolean;
  ageMs: number;
  accuracyM: number | null;
  source: LocationSource;
}

export function createEmptyLocationStatus(): LocationStatus {
  return {
    tier: 'NONE',
    hasPosition: false,
    cruiseData: false,
    speed: false,
    ageMs: 0,
    accuracyM: null,
    source: 'UNKNOWN',
  };
}
