import { describe, expect, it } from 'vitest';
import {
  HorizonLocStamp,
  buildCruisePointList,
  extractCruiseLaneSegments,
  mapBaiduCruiseResponseToRoadData,
  parseHorizonEvent,
  parseLampDynamicResponse,
  selectHeadingAlignedRoute,
} from './baiduMappers';
import { gcj02ToBd09, haversineM, wgs84ToBd09, wgs84ToGcj02 } from './coordUtil';
import { CruiseLaneTracker } from './cruiseLaneTracker';
import { CruiseRequestPolicy } from './cruiseRequestPolicy';
import { formatDistance } from './distanceFormat';
import { LocationQuality, LocationStatusTracker } from './locationQuality';
import {
  cameraTypeFromBaiduCode,
  createEmptyGpsSample,
  type GpsSample,
  type TrafficLightInfo,
} from './models';
import { ServiceFailurePolicy } from './serviceFailurePolicy';
import { filterSpeed } from './speedFilter';
import { TrafficLightResolver } from './trafficLightResolver';

function sampleAt(
  lat: number,
  lng: number,
  speedKmh: number,
  timestampMs = 1_700_000_000_000,
): GpsSample {
  return {
    ...createEmptyGpsSample(),
    latitude: lat,
    longitude: lng,
    speedMps: speedKmh / 3.6,
    bearingDeg: 90,
    accuracyM: 8,
    timestampMs,
    elapsedMs: 10_000,
    hasFix: true,
    hasAccuracy: true,
    hasSpeed: true,
    hasBearing: true,
    source: 'GPS',
  };
}

describe('Baidu mappers, camera codes & protocols', () => {
  it('excludes Baidu code 53 (restriction) from speed enforcement', () => {
    expect(cameraTypeFromBaiduCode(53)).toBe('OTHER');
    expect(cameraTypeFromBaiduCode(1)).toBe('SPEED');
    expect(cameraTypeFromBaiduCode(26)).toBe('MOBILE');
    expect(cameraTypeFromBaiduCode(5)).toBe('INTERVAL');
    expect(cameraTypeFromBaiduCode(9)).toBe('INTERVAL');
  });

  it('maps HTTP cruise response keeping road speedLimit null and separating camera/interval limits', () => {
    const gps = sampleAt(31.23, 121.47, 60);
    const gcj = wgs84ToGcj02(gps.latitude, gps.longitude);
    const resp = {
      status: 0,
      message: 'ok',
      result: {
        routes: [
          {
            route_id: 'r-1',
            data_version: 'v1',
            camera_list: [
              // Non-speed restriction camera 53 very close -> must be ignored for enforcement
              { type: 53, position: `${gcj.lng},${gcj.lat}`, linkid: 1, offset: 10, speed_limit: 40 },
              // Speed camera slightly farther
              {
                type: 1,
                position: `${gcj.lng + 0.001},${gcj.lat}`,
                linkid: 2,
                offset: 120,
                speed_limit: 60,
              },
              // Interval start with 80 limit
              {
                type: 5,
                position: `${gcj.lng + 0.003},${gcj.lat}`,
                linkid: 3,
                offset: 300,
                speed_limit: 80,
              },
            ],
          },
        ],
      },
    };

    const road = mapBaiduCruiseResponseToRoadData(resp, gps, 12345);
    expect(road.isValid).toBe(true);
    expect(road.speedLimit).toBeNull();
    expect(road.cameraAhead).toBe(true);
    expect(road.cameraType).toBe('SPEED');
    expect(road.cameraSpeedLimit).toBe(60);
    expect(road.intervalSpeedLimit).toBe(80);
    expect(road.cameras).toHaveLength(3);
  });

  it('encodes cruise point_list matching Android BaiduCruiseApi format', () => {
    const s = sampleAt(31.23, 121.47, 36, 1_700_000_000_000);
    expect(buildCruisePointList([s])).toBe('121.47,31.23,0,0,0,10,90,8,1,2,4,1700000000');
  });

  it('validates HorizonLocStamp and parses Horizon & Lamp dynamic payloads', () => {
    const now = 1_700_000_100_000;
    expect(HorizonLocStamp.resolve(now, now - 5_000)).toBe(now - 5_000);
    expect(HorizonLocStamp.resolve(now, now - 61_000)).toBeNull();
    expect(HorizonLocStamp.resolve(now, now + 6_000)).toBeNull();
    expect(HorizonLocStamp.resolve(now, 0)).toBeNull();

    const auth = parseHorizonEvent(JSON.stringify({ qt: 'auth', data: { status: 0, message: 'ok' } }));
    expect(auth).toEqual({ kind: 'auth', status: 0, message: 'ok' });

    const lamp = parseLampDynamicResponse({
      status: 0,
      message: 'ok',
      result: [
        {
          road_flow_direction: '11',
          lamp_status_1: 21,
          count_down_1: 18,
          period_1: 20,
          lamp_status_2: 23,
          count_down_2: 30,
          period_2: 30,
          timestamp: 1_700_000_000,
        },
        {
          road_flow_direction: '12',
          lamp_status_1: 23,
          count_down_1: 12,
          period_1: 15,
          timestamp: 1_700_000_000,
        },
      ],
    });
    expect(lamp.timestampMs).toBe(1_700_000_000_000);
    expect(lamp.directions).toHaveLength(2);
    expect(lamp.directions[0].flow).toBe('STRAIGHT');
    expect(lamp.directions[1].flow).toBe('LEFT');

    // Missing timestamp stays 0 (never replaced by local clock)
    const missingTs = parseLampDynamicResponse({
      status: 0,
      result: [{ road_flow_direction: '11', lamp_status_1: 21, count_down_1: 10, period_1: 10 }],
    });
    expect(missingTs.timestampMs).toBe(0);
  });

  it('parses real-car visual_instructions lane_info (reversed left-to-right) and never borrows cross-street candidate lanes', () => {
    // Car heading East (90 deg)
    const gps = sampleAt(31.26, 120.857, 40);
    const gcj = wgs84ToGcj02(gps.latitude, gps.longitude);
    const resp = {
      status: 0,
      message: 'ok',
      result: {
        routes: [
          {
            route_id: 'straight-east-no-lanes',
            steps: [
              {
                // Path going East (~90 deg)
                path: `${gcj.lng},${gcj.lat};${gcj.lng + 0.002},${gcj.lat}`,
                guidance: {},
              },
            ],
          },
          {
            route_id: 'turn-north-with-lanes',
            steps: [
              {
                // Path going North (~0 deg) with lanes that MUST NOT be borrowed when car goes East
                path: `${gcj.lng},${gcj.lat};${gcj.lng},${gcj.lat + 0.002}`,
                guidance: {
                  visual_instructions: [
                    {
                      distance_to_origin: 180,
                      position: `${gcj.lng},${gcj.lat + 0.0018}`,
                      lane_info: [
                        {
                          distance_to_gdpt: 150,
                          position: `${gcj.lng},${gcj.lat + 0.0005}`,
                          hide_distance_to_gdpt: 0,
                          hide_position: `${gcj.lng},${gcj.lat + 0.0018}`,
                          lanes: [
                            {
                              direction_highlight: [
                                { direction: 2, highlight: true },
                                { direction: 4, highlight: false },
                              ],
                            },
                            { direction_highlight: [{ direction: 3, highlight: false }] },
                            { direction_highlight: [{ direction: 4, highlight: false }] },
                          ],
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    };

    // Moving East: strictly sticks with route[0] (no lanes)
    const eastRoad = mapBaiduCruiseResponseToRoadData(resp, gps, 10_000);
    expect(eastRoad.roadId).toBe('straight-east-no-lanes');
    expect(eastRoad.lanes).toEqual([]);
    expect(eastRoad.laneSegments).toEqual([]);

    // Now car has turned North (0 deg): selects heading-aligned route[1] and reverses lanes right->left to left->right
    const northGps = { ...gps, bearingDeg: 2 };
    const selected = selectHeadingAlignedRoute(resp.result.routes, northGps);
    expect(selected.route_id).toBe('turn-north-with-lanes');
    const segments = extractCruiseLaneSegments(selected);
    expect(segments).toHaveLength(1);
    expect(segments[0].approachBearingDeg).not.toBeNull();
    expect(segments[0].approachBearingDeg!).toBeLessThan(10);
    // Reversed (left -> right): LEFT | UTURN | LEFT+RIGHT
    expect(segments[0].lanes.map((l) => l.directions)).toEqual([
      ['LEFT'],
      ['UTURN'],
      ['LEFT', 'RIGHT'],
    ]);
  });
});

describe('CruiseLaneTracker (v3.2.6 1 Hz progression, eviction, and same-road hold)', () => {
  it('advances across cached intersections, evicts behind/turn-off, protects red-light standstill, and holds same-road empty refresh', () => {
    const tracker = new CruiseLaneTracker();
    // Two intersections heading North (bearing 0 deg) along lng=120.860
    const seg1 = {
      lanes: [{ directions: ['LEFT' as const] }, { directions: ['STRAIGHT' as const] }],
      showLat: 31.26,
      showLng: 120.86,
      hideLat: 31.2615, // ~167 m north of 31.2600
      hideLng: 120.86,
      guideLat: 31.2615,
      guideLng: 120.86,
      approachBearingDeg: 0,
      fallbackDistM: 167,
    };
    const seg2 = {
      lanes: [{ directions: ['STRAIGHT' as const] }, { directions: ['RIGHT' as const] }],
      showLat: 31.2635,
      showLng: 120.86,
      hideLat: 31.265, // ~556 m north of 31.2600 (~389 m north of 31.2615)
      hideLng: 120.86,
      guideLat: 31.265,
      guideLng: 120.86,
      approachBearingDeg: 0,
      fallbackDistM: 556,
    };

    const startState = {
      nowMs: 10_000,
      carLatGcj02: 31.2602,
      carLngGcj02: 120.86,
      speedMps: 10,
      hasSpeed: true,
      bearingDeg: 0,
      hasBearing: true,
    };
    tracker.onRefresh([seg1, seg2], startState);
    expect(tracker.resolveLanes(startState)).toEqual(seg1.lanes);

    // Waiting at red light (< 1.5 m/s) with bearing jittering to 180 deg must NOT evict seg1
    expect(
      tracker.resolveLanes({
        ...startState,
        nowMs: 15_000,
        carLatGcj02: 31.2612,
        speedMps: 0,
        bearingDeg: 180,
      }),
    ).toEqual(seg1.lanes);

    // Transient empty refresh while still heading North on the same road (< 40 deg, <= 45 s) keeps seg1
    const prePassState = {
      ...startState,
      nowMs: 25_000,
      carLatGcj02: 31.2611,
      bearingDeg: 8,
    };
    tracker.onRefresh([], prePassState);
    expect(tracker.resolveLanes(prePassState)).toEqual(seg1.lanes);

    // Car drives ~45 m past seg1 stop line heading North -> seg1 evicted, smoothly advances to seg2!
    const pastSeg1State = {
      ...startState,
      nowMs: 30_000,
      carLatGcj02: 31.2619,
      bearingDeg: 0,
    };
    expect(tracker.resolveLanes(pastSeg1State)).toEqual(seg2.lanes);

    // Car turns East (bearing 90 deg, >= 65 deg off approachBearing 0) -> seg2 immediately evicted
    const turnedEastState = {
      ...startState,
      nowMs: 35_000,
      carLatGcj02: 31.262,
      carLngGcj02: 120.8605,
      bearingDeg: 90,
    };
    expect(tracker.resolveLanes(turnedEastState)).toEqual([]);
  });

  it('shows ahead lanes beyond 500 m, expires stale cache after 150 s, and falls back to cachedRoadBearingDeg on turn-off (CE-023)', () => {
    const tracker = new CruiseLaneTracker();
    // Intersection ~850 m north of car with missing approachBearingDeg (null)
    const farSeg = {
      lanes: [{ directions: ['LEFT' as const] }, { directions: ['STRAIGHT' as const] }],
      showLat: null,
      showLng: null,
      hideLat: 31.2676,
      hideLng: 120.86,
      guideLat: 31.2676,
      guideLng: 120.86,
      approachBearingDeg: null,
      fallbackDistM: 850,
    };

    const startState = {
      nowMs: 10_000,
      carLatGcj02: 31.26,
      carLngGcj02: 120.86,
      speedMps: 10,
      hasSpeed: true,
      bearingDeg: 0,
      hasBearing: true,
    };
    tracker.onRefresh([farSeg], startState);

    // Visible immediately at ~845 m (no 500 m gate) and stays steady across 500 m
    expect(tracker.resolveLanes(startState)).toEqual(farSeg.lanes);
    expect(
      tracker.resolveLanes({ ...startState, nowMs: 40_000, carLatGcj02: 31.2635 }),
    ).toEqual(farSeg.lanes);

    // Same-road transient empty refresh at +60 s (CE-024 cadence) still holds smoothly (<= 90 s)
    const at60s = { ...startState, nowMs: 70_000, carLatGcj02: 31.2645 };
    tracker.onRefresh([], at60s);
    expect(tracker.resolveLanes(at60s)).toEqual(farSeg.lanes);
    // Past 90 s same-road empty hold -> clears
    expect(tracker.resolveLanes({ ...at60s, nowMs: 101_000 })).toEqual([]);

    // Re-seed and verify non-empty cache expires after > 150 s (SEGMENT_MAX_AGE_MS)
    tracker.onRefresh([farSeg], startState);
    expect(tracker.resolveLanes({ ...startState, nowMs: 159_000 })).toEqual(farSeg.lanes);
    expect(tracker.resolveLanes({ ...startState, nowMs: 161_000 })).toEqual([]);

    // Re-seed and verify missing approachBearingDeg falls back to cachedRoadBearingDeg (0 deg) on >= 65 deg turn
    tracker.onRefresh([farSeg], startState);
    // Stationary red-light bearing jitter must NOT evict
    expect(
      tracker.resolveLanes({ ...startState, nowMs: 20_000, speedMps: 0.2, bearingDeg: 90 }),
    ).toEqual(farSeg.lanes);
    // Moving turn East (90 deg >= 65 deg off cachedRoadBearingDeg 0 deg) evicts immediately
    expect(
      tracker.resolveLanes({ ...startState, nowMs: 25_000, speedMps: 8, bearingDeg: 90 }),
    ).toEqual([]);
  });
});

describe('TrafficLightResolver', () => {
  it('advances across phases by periodSec and hides unknown or unstamped countdowns', () => {
    const info: TrafficLightInfo = {
      distanceM: 120,
      timestampMs: 100_000,
      phases: [
        { state: 'RED', countdownSec: 25, periodSec: 20 },
        { state: 'GREEN', countdownSec: 30, periodSec: 30 },
      ],
      directions: [],
    };
    // Capped to periodSec (20) at t=0
    expect(TrafficLightResolver.resolve(info, 100_000)).toEqual({ state: 'RED', seconds: 20 });
    expect(TrafficLightResolver.resolve(info, 105_000)).toEqual({ state: 'RED', seconds: 15 });
    // Flips to GREEN at elapsed=20s
    expect(TrafficLightResolver.resolve(info, 120_000)).toEqual({ state: 'GREEN', seconds: 30 });
    expect(TrafficLightResolver.resolve(info, 130_000)).toEqual({ state: 'GREEN', seconds: 20 });
    // Expired beyond total period
    expect(TrafficLightResolver.resolve(info, 160_000)).toBeNull();
    // Unstamped rejected
    expect(TrafficLightResolver.resolve({ ...info, timestampMs: 0 }, 100_000)).toBeNull();
    // Future skew > 60s rejected
    expect(TrafficLightResolver.resolve(info, 30_000)).toBeNull();
  });
});

describe('CruiseRequestPolicy & ServiceFailurePolicy', () => {
  it('converges refresh cadence (60s normal / 120s detection / 30s+800m highway / 15s+80m+50deg turn / 90s stationary) and preserves 302 quota backoff (CE-024)', () => {
    const policy = new CruiseRequestPolicy();
    const s0 = sampleAt(31.23, 121.47, 0);
    expect(policy.shouldRequest(1_000, s0, false)).toEqual({
      request: true,
      detection: true,
      reason: 'due',
    });
    policy.onResponse(1_000, 0);

    // Stationary without valid road data retries only after 90 s (blocked at 60 s)
    expect(policy.shouldRequest(61_000, s0, false).request).toBe(false);
    // Stationary with valid data and <25 m movement -> blocked even after 100 s
    expect(policy.shouldRequest(101_000, s0, true).request).toBe(false);

    // Moving >= 5 km/h: throttled at 30 s, due at 60 s, and stays on /refresh (detection=false) at 65 s (< 120 s)
    const moving = sampleAt(31.23, 121.47, 40);
    expect(policy.shouldRequest(31_000, moving, true).request).toBe(false);
    expect(policy.shouldRequest(66_000, moving, true)).toEqual({
      request: true,
      detection: false,
      reason: 'due',
    });
    policy.onResponse(66_000, 0);

    // Highway (>= 80 km/h): requires >= 30 s AND >= 800 m
    const highwayShortDist = sampleAt(31.23, 121.473, 100); // ~285 m east
    expect(policy.shouldRequest(97_000, highwayShortDist, true).request).toBe(false);
    const highwayFar = sampleAt(31.23, 121.48, 100); // ~950 m east
    expect(policy.shouldRequest(97_000, highwayFar, true)).toEqual({
      request: true,
      detection: false,
      reason: 'highway',
    });
    policy.onResponse(97_000, 0);

    // Turn early refresh: requires >= 15 s, >= 80 m, heading diff >= 50 deg
    const earlySmallTurn = { ...sampleAt(31.2305, 121.4805, 40), bearingDeg: 45 }; // 45 deg < 50 deg
    expect(policy.shouldRequest(115_000, earlySmallTurn, true).request).toBe(false);
    const earlyShortTime = { ...sampleAt(31.2308, 121.4808, 40), bearingDeg: 10 }; // 10 s < 15 s
    expect(policy.shouldRequest(107_000, earlyShortTime, true).request).toBe(false);
    const turnedEnough = { ...sampleAt(31.2308, 121.4808, 40), bearingDeg: 10 }; // ~117 m, 80 deg, 18 s
    expect(policy.shouldRequest(115_000, turnedEnough, true)).toEqual({
      request: true,
      detection: false,
      reason: 'turn',
    });

    // Stale > 120 s without successful response falls back to /detection
    expect(policy.shouldRequest(220_000, turnedEnough, true)).toEqual({
      request: true,
      detection: true,
      reason: 'due',
    });

    // 302 quota trips 15min backoff and survives resetSession
    expect(policy.onResponse(220_000, 302)).toBe(true);
    policy.resetSession();
    expect(policy.shouldRequest(221_000, moving, false)).toEqual({
      request: false,
      detection: false,
      reason: 'quota',
    });
    expect(policy.quotaRemainingMs(221_000)).toBe(15 * 60_000 - 1_000);
  });

  it('ServiceFailurePolicy checks quota words before status 401 and computes backoff', () => {
    expect(ServiceFailurePolicy.classify(401, '并发超限')).toBe('QUOTA');
    expect(ServiceFailurePolicy.classify(401, 'unauthorized')).toBe('AUTH');
    expect(ServiceFailurePolicy.classify(302, '')).toBe('QUOTA');
    expect(ServiceFailurePolicy.classify(0, 'ok')).toBe('NONE');
    expect(ServiceFailurePolicy.retryDelayMs('AUTH', 0)).toBe(30 * 60_000);
    expect(ServiceFailurePolicy.retryDelayMs('QUOTA', 0)).toBe(15 * 60_000);
    expect(ServiceFailurePolicy.retryDelayMs('TRANSIENT', 0)).toBe(2_000);
    expect(ServiceFailurePolicy.retryDelayMs('TRANSIENT', 4)).toBe(30_000);
  });
});

describe('LocationQuality, CoordUtil, SpeedFilter & DistanceFormat', () => {
  it('grades Web Geolocation by accuracy <= 25m, freshness, and 2.5s anti-flicker hold', () => {
    const tracker = new LocationStatusTracker();
    const good = sampleAt(31.23, 121.47, 50, 100_000);
    good.elapsedMs = 10_000;
    good.accuracyM = 15;

    const st1 = tracker.evaluate(good, 10_500, 100_500);
    expect(st1.tier).toBe('GOOD');
    expect(st1.cruiseData).toBe(true);
    expect(st1.speed).toBe(true);

    // Coarse fix (>25m) drops raw tier to APPROXIMATE, but 2.5s hold keeps speed/cruiseData alive
    const coarse = { ...good, accuracyM: 40, elapsedMs: 11_000 };
    const stHeld = tracker.evaluate(coarse, 11_500, 101_500);
    expect(stHeld.tier).toBe('APPROXIMATE');
    expect(stHeld.speed).toBe(true);

    // After 2.5s hold expires (10_500 + 2_500 = 13_000), speed & cruiseData drop
    const stExpired = tracker.evaluate(coarse, 13_100, 103_100);
    expect(stExpired.cruiseData).toBe(false);
    expect(stExpired.speed).toBe(false);

    // Missing speed hides speed even when GOOD
    const noSpeed = { ...good, hasSpeed: false, elapsedMs: 14_000, timestampMs: 104_000 };
    expect(LocationQuality.canShowSpeed(noSpeed, 14_500, 104_500)).toBe(false);

    // Late/cached iOS Safari fix: freshly received (elapsedAge = 0) but pos.timestamp is 15s old
    const cachedFix = { ...good, elapsedMs: 20_000, timestampMs: 100_000 };
    expect(LocationQuality.ageMs(cachedFix, 20_000, 115_000)).toBe(15_000);
    expect(LocationQuality.canFeedRoadData(cachedFix, 20_000, 115_000)).toBe(false);
    expect(LocationQuality.canShowSpeed(cachedFix, 20_000, 115_000)).toBe(false);

    // Fast <=120s cached seed allows map rendering (APPROXIMATE) but strictly blocks cruise data & speed
    const fastSeed = { ...good, elapsedMs: 21_000, timestampMs: 115_000, accuracyM: 5, isCachedSeed: true };
    expect(LocationQuality.tierOf(fastSeed, 21_000, 115_500)).toBe('APPROXIMATE');
    expect(LocationQuality.canShowMap(fastSeed, 21_000, 115_500)).toBe(true);
    expect(LocationQuality.canFeedRoadData(fastSeed, 21_000, 115_500)).toBe(false);
    expect(LocationQuality.canShowSpeed(fastSeed, 21_000, 115_500)).toBe(false);
  });

  it('converts coordinates, computes haversine, filters speed deadband, and formats distance', () => {
    const gcj = wgs84ToGcj02(31.2304, 121.4737);
    expect(Math.abs(gcj.lat - 31.2304)).toBeGreaterThan(0.0005);
    const bd = wgs84ToBd09(31.2304, 121.4737);
    expect(bd).toEqual(gcj02ToBd09(gcj.lat, gcj.lng));
    // Outside China passes through unchanged
    expect(wgs84ToGcj02(37.7749, -122.4194)).toEqual({ lat: 37.7749, lng: -122.4194 });

    expect(haversineM(31.0, 121.0, 31.0, 121.0)).toBe(0);
    expect(haversineM(31.0, 121.0, 31.001, 121.0)).toBeGreaterThan(100);

    expect(filterSpeed(-1)).toBe(0);
    expect(filterSpeed(1.9)).toBe(0);
    expect(filterSpeed(2.0)).toBe(2.0);

    expect(formatDistance(0)).toBe('0m');
    expect(formatDistance(450.4)).toBe('450m');
    expect(formatDistance(1000)).toBe('1.0km');
    expect(formatDistance(2350)).toBe('2.4km');
  });
});
