import { haversineM, wgs84ToGcj02 } from './coordUtil';
import {
  CRUISE_LANE_APPROACH_MIN_SPAN_M,
  CRUISE_LANE_MIN_MOVING_SPEED_MPS,
  selectImmediateCruiseLanes,
} from './cruiseLaneTracker';
import {
  type CameraInfo,
  type CruiseLaneSegment,
  type DirectionalTrafficLight,
  type GpsSample,
  type Lane,
  type LaneDirection,
  type RoadData,
  type TrafficLightPhase,
  cameraTypeFromBaiduCode,
  createEmptyRoadData,
  isSpeedEnforcement,
  laneDirectionFromBaiduCode,
  trafficLightFlowFromRoadFlow,
  trafficLightStateFromLampStatus,
} from './models';
import { angleDiffDeg, bearingDegBetween } from './passedCameraTracker';

const INTERVAL_START_TYPE = 5;
const INTERVAL_END_TYPE = 9;
const ROUTE_HEADING_MAX_DIFF_DEG = 45.0;
const ROUTE_PATH_SPAN_MIN_M = 15.0;

export interface BaiduLaneDirectionHighlight {
  direction?: number;
  highlight?: boolean;
}

export interface BaiduLane {
  direction?: number[];
  direction_highlight?: BaiduLaneDirectionHighlight[];
}

export interface BaiduLaneInfo {
  distance_to_gdpt?: number;
  linkid?: number | string;
  position?: string;
  hide_distance_to_gdpt?: number;
  hide_linkid?: number | string;
  hide_position?: string;
  lanes?: BaiduLane[];
}

export interface BaiduCamera {
  type?: number;
  priority?: number;
  position?: string;
  linkid?: number | string;
  offset?: number;
  speed_limit?: number | null;
}

export interface BaiduVisualInstruction {
  distance_to_origin?: number;
  linkid?: number | string;
  position?: string;
  lane_info?: BaiduLaneInfo[];
}

export interface BaiduGuidance {
  visual_instructions?: BaiduVisualInstruction[];
}

export interface BaiduStep {
  distance?: number;
  path?: string;
  guidance?: BaiduGuidance | null;
}

export interface BaiduRoute {
  route_id?: string;
  data_version?: string;
  distance?: number;
  linkids?: string;
  camera_list?: BaiduCamera[];
  lane_info?: BaiduLaneInfo[];
  steps?: BaiduStep[];
}

export interface BaiduResult {
  total?: number;
  routes?: BaiduRoute[];
}

export interface BaiduCruiseResponse {
  status?: number;
  message?: string;
  result?: BaiduResult | null;
}

function parsePosOrNull(s: string | null | undefined): { lng: number; lat: number } | null {
  if (!s || !s.trim()) return null;
  const parts = s.split(',');
  if (parts.length !== 2) return null;
  const lng = Number(parts[0].trim());
  const lat = Number(parts[1].trim());
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (lat === 0 && lng === 0) return null;
  return { lng, lat };
}

function laneOrder(d: LaneDirection): number {
  switch (d) {
    case 'UTURN':
      return 0;
    case 'LEFT':
      return 1;
    case 'SLIGHT_LEFT':
      return 2;
    case 'STRAIGHT':
      return 3;
    case 'SLIGHT_RIGHT':
      return 4;
    case 'RIGHT':
      return 5;
    default:
      return 6;
  }
}

function mapBaiduLanes(rawLanes: BaiduLane[]): Lane[] {
  const reversed = [...rawLanes].reverse();
  const out: Lane[] = [];
  for (const lane of reversed) {
    const fromHighlight = (lane.direction_highlight ?? [])
      .map((item) => laneDirectionFromBaiduCode(item.direction ?? 0))
      .filter((d) => d !== 'EMPTY');
    const source =
      fromHighlight.length > 0
        ? fromHighlight
        : (lane.direction ?? [])
            .map((code) => laneDirectionFromBaiduCode(code))
            .filter((d) => d !== 'EMPTY');
    const distinct = Array.from(new Set(source)).sort((a, b) => laneOrder(a) - laneOrder(b));
    if (distinct.length > 0) {
      out.push({ directions: distinct });
    }
  }
  return out;
}

function parseStepPathPoints(pathStr: string | null | undefined): Array<{ lng: number; lat: number }> {
  if (!pathStr || !pathStr.trim()) return [];
  const points: Array<{ lng: number; lat: number }> = [];
  for (const token of pathStr.split(';')) {
    const pt = parsePosOrNull(token);
    if (pt) points.push(pt);
  }
  return points;
}

/**
 * Estimates the initial travel heading of a candidate route from `steps[].path`.
 * Returns null if the route carries fewer than two points spanning >= 15 m.
 */
export function routeInitialBearingDeg(route: BaiduRoute): number | null {
  let origin: { lng: number; lat: number } | null = null;
  for (const step of route.steps ?? []) {
    const pts = parseStepPathPoints(step.path);
    for (const pt of pts) {
      if (!origin) {
        origin = pt;
        continue;
      }
      if (haversineM(origin.lat, origin.lng, pt.lat, pt.lng) >= ROUTE_PATH_SPAN_MIN_M) {
        return bearingDegBetween(origin.lat, origin.lng, pt.lat, pt.lng);
      }
    }
  }
  return null;
}

/**
 * Selects the heading-aligned candidate route without ever borrowing lanes from cross-street branches.
 * - When stationary or lacking valid bearing, always stays on `routes[0]`.
 * - When moving with valid bearing, keeps `routes[0]` whenever its initial heading is aligned (<= 45 deg)
 *   or unknown; only switches to an alternative candidate if `routes[0]` clearly diverges (> 45 deg)
 *   and another candidate is strictly aligned with the vehicle heading.
 */
export function selectHeadingAlignedRoute(routes: BaiduRoute[], gps: GpsSample): BaiduRoute {
  if (routes.length <= 1) return routes[0];
  if (!gps.hasBearing || !gps.hasSpeed || gps.speedMps < CRUISE_LANE_MIN_MOVING_SPEED_MPS) {
    return routes[0];
  }

  const primaryBearing = routeInitialBearingDeg(routes[0]);
  if (primaryBearing === null) return routes[0];
  const primaryDiff = angleDiffDeg(gps.bearingDeg, primaryBearing);
  if (primaryDiff <= ROUTE_HEADING_MAX_DIFF_DEG) {
    return routes[0];
  }

  let bestRoute = routes[0];
  let bestDiff = primaryDiff;
  for (let i = 1; i < routes.length; i++) {
    const candidateBearing = routeInitialBearingDeg(routes[i]);
    if (candidateBearing === null) continue;
    const diff = angleDiffDeg(gps.bearingDeg, candidateBearing);
    if (diff <= ROUTE_HEADING_MAX_DIFF_DEG && diff < bestDiff) {
      bestDiff = diff;
      bestRoute = routes[i];
    }
  }
  return bestRoute;
}

/**
 * Extracts all intersection lane segments along a selected route (primary path:
 * `steps[].guidance.visual_instructions[].lane_info[]`, with top-level `route.lane_info[]` fallback).
 */
export function extractCruiseLaneSegments(route: BaiduRoute): CruiseLaneSegment[] {
  const segments: CruiseLaneSegment[] = [];
  const seenKeys = new Set<string>();

  const pushInfo = (
    info: BaiduLaneInfo,
    guidePosRaw: string | null | undefined,
    fallbackDistM: number,
  ) => {
    const rawLanes = info.lanes ?? [];
    if (rawLanes.length === 0) return;
    const mappedLanes = mapBaiduLanes(rawLanes);
    if (mappedLanes.length === 0) return;

    const showPos = parsePosOrNull(info.position);
    const hidePos = parsePosOrNull(info.hide_position);
    const guidePos = parsePosOrNull(guidePosRaw);
    const stopPos = hidePos ?? guidePos;

    let approachBearingDeg: number | null = null;
    if (
      showPos &&
      stopPos &&
      haversineM(showPos.lat, showPos.lng, stopPos.lat, stopPos.lng) >=
        CRUISE_LANE_APPROACH_MIN_SPAN_M
    ) {
      approachBearingDeg = bearingDegBetween(showPos.lat, showPos.lng, stopPos.lat, stopPos.lng);
    }

    const dedupAnchor = stopPos ?? showPos;
    const key = dedupAnchor
      ? `${Math.round(dedupAnchor.lat * 1e5)}|${Math.round(dedupAnchor.lng * 1e5)}|${mappedLanes.length}`
      : `fallback|${fallbackDistM}|${mappedLanes.length}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    segments.push({
      lanes: mappedLanes,
      showLat: showPos?.lat ?? null,
      showLng: showPos?.lng ?? null,
      hideLat: hidePos?.lat ?? null,
      hideLng: hidePos?.lng ?? null,
      guideLat: guidePos?.lat ?? null,
      guideLng: guidePos?.lng ?? null,
      approachBearingDeg,
      fallbackDistM,
    });
  };

  for (const step of route.steps ?? []) {
    for (const vi of step.guidance?.visual_instructions ?? []) {
      const fallback =
        (vi.distance_to_origin ?? 0) > 0
          ? Number(vi.distance_to_origin)
          : Number.POSITIVE_INFINITY;
      for (const info of vi.lane_info ?? []) {
        pushInfo(info, vi.position, fallback);
      }
    }
  }
  for (const info of route.lane_info ?? []) {
    pushInfo(info, null, 0.0);
  }

  return segments;
}

function minBy<T>(items: T[], selector: (item: T) => number): T | null {
  if (items.length === 0) return null;
  let best = items[0];
  let bestVal = selector(best);
  for (let i = 1; i < items.length; i++) {
    const val = selector(items[i]);
    if (val < bestVal) {
      best = items[i];
      bestVal = val;
    }
  }
  return best;
}

/**
 * 1:1 port of Android BaiduMappers.toRoadData.
 * HTTP cruise response has no current-link road speed limit; speedLimit is strictly null.
 */
export function mapBaiduCruiseResponseToRoadData(
  resp: BaiduCruiseResponse,
  gps: GpsSample,
  nowMs: number,
): RoadData {
  if (resp.status !== 0) {
    return { ...createEmptyRoadData(), timestampMs: nowMs, isValid: false };
  }
  const routes = resp.result?.routes ?? [];
  if (routes.length === 0) {
    return { ...createEmptyRoadData(), timestampMs: nowMs, isValid: false };
  }
  const route = selectHeadingAlignedRoute(routes, gps);

  const { lat: gLat, lng: gLng } = wgs84ToGcj02(gps.latitude, gps.longitude);
  const cameras: CameraInfo[] = [];
  for (const c of route.camera_list ?? []) {
    const pos = parsePosOrNull(c.position);
    if (!pos) continue;
    const rawType = c.type ?? 0;
    cameras.push({
      type: cameraTypeFromBaiduCode(rawType),
      speedLimit: typeof c.speed_limit === 'number' ? c.speed_limit : null,
      priority: c.priority ?? 0,
      latitude: pos.lat,
      longitude: pos.lng,
      linkId: c.linkid !== undefined && c.linkid !== null ? String(c.linkid) : '0',
      offsetM: Number(c.offset ?? 0),
      distanceM: haversineM(gLat, gLng, pos.lat, pos.lng),
      rawType,
    });
  }

  const speedCams = cameras.filter((c) => isSpeedEnforcement(c.type));
  const nearest = minBy(speedCams, (c) => c.distanceM);

  const intervalCamsWithLimit = cameras.filter(
    (c) =>
      (c.rawType === INTERVAL_START_TYPE || c.rawType === INTERVAL_END_TYPE) &&
      (c.speedLimit ?? 0) > 0,
  );
  const nearestInterval = minBy(intervalCamsWithLimit, (c) => c.distanceM);
  const intervalLimit =
    nearestInterval?.speedLimit && nearestInterval.speedLimit > 0
      ? nearestInterval.speedLimit
      : null;

  const laneSegments = extractCruiseLaneSegments(route);
  const lanes = selectImmediateCruiseLanes(laneSegments, gLat, gLng);

  return {
    ...createEmptyRoadData(),
    roadId: route.route_id ?? '',
    dataVersion: route.data_version ?? '',
    // Never promote a camera's speed_limit to the road limit.
    speedLimit: null,
    cameraSpeedLimit:
      nearest?.speedLimit && nearest.speedLimit > 0 ? nearest.speedLimit : null,
    intervalSpeedLimit: intervalLimit,
    cameras,
    lanes,
    laneSegments,
    cameraAhead: nearest !== null,
    cameraType: nearest?.type ?? 'OTHER',
    distanceToCameraM: nearest?.distanceM ?? 0.0,
    timestampMs: nowMs,
    isValid: true,
  };
}

function clampInt(val: number, min: number, max: number): number {
  const truncated = Math.trunc(val);
  return Math.max(min, Math.min(max, truncated));
}

/**
 * 1:1 port of BaiduCruiseApi.kt `point_list` encoding.
 */
export function buildCruisePointList(track: GpsSample[]): string {
  return track
    .map((g) =>
      [
        g.longitude,
        g.latitude,
        0,
        0,
        0,
        clampInt(g.speedMps, 0, 56),
        clampInt(g.bearingDeg, 0, 359),
        clampInt(g.accuracyM, 0, 2000),
        1,
        2,
        4,
        Math.trunc(g.timestampMs / 1000),
      ].join(','),
    )
    .join(';');
}

/**
 * 1:1 port of Android HorizonLocStamp.kt.
 */
export const HorizonLocStamp = {
  MAX_AGE_MS: 60_000,
  MAX_FUTURE_MS: 5_000,

  resolve(nowMs: number, sampleTimestampMs: number): number | null {
    if (sampleTimestampMs <= 0) return null;
    if (sampleTimestampMs > nowMs + HorizonLocStamp.MAX_FUTURE_MS) return null;
    if (nowMs - sampleTimestampMs > HorizonLocStamp.MAX_AGE_MS) return null;
    return sampleTimestampMs;
  },
} as const;

export interface HorizonPosition {
  path_id?: number;
  link_id?: number;
  offset?: number;
  speed?: number;
  dir?: number;
  probability?: number;
  elevated?: number;
}

export interface HorizonLink {
  link_id: number;
  path_id?: number;
  offset?: number;
  length?: number;
  distance_to_pos?: number;
  speed_limit?: number | null;
  speed_limit_type?: number | null;
  road_name?: string | null;
  lanenum?: number | null;
  road_grade?: number | null;
}

export interface HorizonCamera {
  distance_to_pos?: number;
  type?: number;
  speed_limit?: number | null;
  loc?: number[] | null;
  linkid?: number | null;
  offset?: number | null;
  path_id?: number | null;
  angle?: number | null;
}

export interface HorizonTrafficLightStatus {
  count_down?: number;
  lamp_status?: number;
  period?: number | null;
}

export interface HorizonTrafficLight {
  path_id?: number;
  link_id?: number;
  offset?: number;
  distance_to_pos?: number;
  timestamp?: number;
  status?: HorizonTrafficLightStatus[] | null;
  loc?: number[] | null;
  road_flow_direction?: string | null;
  simple_eight_direction?: string | null;
  on_route?: number | null;
  comfrom?: number | null;
}

export type HorizonEvent =
  | { kind: 'auth'; status: number; message: string | null }
  | { kind: 'position'; position: HorizonPosition; version: number }
  | { kind: 'links'; links: HorizonLink[]; version: number }
  | { kind: 'cameras'; cameras: HorizonCamera[]; version: number }
  | { kind: 'trafficLights'; lights: HorizonTrafficLight[]; version: number; serverTsMs: number }
  | { kind: 'ack'; ids: number[] }
  | { kind: 'unknown' };

export function parseHorizonEvent(raw: string): HorizonEvent | null {
  let root: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    root = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  const qt = typeof root.qt === 'string' ? root.qt : null;
  const data =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : null;
  if (!qt || !data) return null;

  if (qt === 'auth') {
    return {
      kind: 'auth',
      status: typeof data.status === 'number' ? data.status : -1,
      message: typeof data.message === 'string' ? data.message : null,
    };
  }
  if (qt !== 'horizon') return { kind: 'unknown' };

  const version = typeof data.version === 'number' ? data.version : 0;
  const rawServerTs = typeof root.ts === 'number' ? root.ts : 0;
  const serverTsMs =
    rawServerTs <= 0
      ? 0
      : rawServerTs < 100_000_000_000
        ? rawServerTs * 1000
        : rawServerTs;

  if (data.position && typeof data.position === 'object') {
    return { kind: 'position', position: data.position as HorizonPosition, version };
  }
  if (Array.isArray(data.link)) {
    return { kind: 'links', links: data.link as HorizonLink[], version };
  }
  if (Array.isArray(data.camera_list)) {
    return { kind: 'cameras', cameras: data.camera_list as HorizonCamera[], version };
  }
  if (Array.isArray(data.traffic_light)) {
    return {
      kind: 'trafficLights',
      lights: data.traffic_light as HorizonTrafficLight[],
      version,
      serverTsMs,
    };
  }
  if (Array.isArray(data.ack)) {
    return { kind: 'ack', ids: data.ack as number[] };
  }
  return { kind: 'unknown' };
}

export interface LampDynamicParsed {
  status: number | null;
  message: string | null;
  /** Baidu data generation time in ms; 0 when absent (never substituted with local clock). */
  timestampMs: number;
  directions: DirectionalTrafficLight[];
}

/**
 * 1:1 port of Android LampDynamicClient dynamic_lamp_search response parsing.
 */
export function parseLampDynamicResponse(root: unknown): LampDynamicParsed {
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    return { status: null, message: null, timestampMs: 0, directions: [] };
  }
  const obj = root as Record<string, unknown>;
  const status = typeof obj.status === 'number' ? obj.status : null;
  const message = typeof obj.message === 'string' ? obj.message : null;
  if (status !== 0 || !Array.isArray(obj.result)) {
    return { status, message, timestampMs: 0, directions: [] };
  }

  const seenFlows = new Set<string>();
  const parsed: DirectionalTrafficLight[] = [];

  for (const el of obj.result) {
    if (!el || typeof el !== 'object' || Array.isArray(el)) continue;
    const item = el as Record<string, unknown>;
    const flow = trafficLightFlowFromRoadFlow(
      typeof item.road_flow_direction === 'string' ? item.road_flow_direction : null,
    );
    if (seenFlows.has(flow)) continue;

    const phases: TrafficLightPhase[] = [];
    for (let i = 1; i <= 4; i++) {
      const lampStatus = item[`lamp_status_${i}`];
      if (typeof lampStatus !== 'number') break;
      const countDown = typeof item[`count_down_${i}`] === 'number' ? (item[`count_down_${i}`] as number) : 0;
      const period = typeof item[`period_${i}`] === 'number' ? (item[`period_${i}`] as number) : 0;
      const usablePeriod =
        period >= 1 && period <= 600
          ? period
          : countDown >= 1 && countDown <= 600
            ? countDown
            : null;
      if (usablePeriod === null) break;
      phases.push({
        state: trafficLightStateFromLampStatus(lampStatus),
        countdownSec: Math.max(0, countDown),
        periodSec: usablePeriod,
      });
    }

    if (phases.length > 0) {
      seenFlows.add(flow);
      parsed.push({ flow, phases });
    }
  }

  const useful = parsed.filter((d) => d.flow !== 'OTHER');
  const directions = useful.length > 0 ? useful : parsed;

  const first = obj.result[0] as Record<string, unknown> | undefined;
  const tsRaw = first && typeof first.timestamp === 'number' ? first.timestamp : 0;
  const timestampMs =
    tsRaw > 10_000_000_000 ? tsRaw : tsRaw > 0 ? tsRaw * 1000 : 0;

  return { status, message, timestampMs, directions };
}
