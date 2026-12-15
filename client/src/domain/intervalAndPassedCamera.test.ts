import { describe, expect, it } from 'vitest';
import { haversineM, toRadians } from './coordUtil';
import { IntervalEngine } from './intervalEngine';
import { IntervalTracker, carryIntervalAcrossRefresh } from './intervalTracker';
import {
  type CameraInfo,
  type IntervalSnapshot,
  createEmptyIntervalSnapshot,
  createEmptyRoadData,
} from './models';
import { PassedCameraTracker } from './passedCameraTracker';

const ORIGIN_LAT = 31.0;
const ORIGIN_LNG = 121.0;

function gcjAt(eastM: number, northM = 0.0): { lat: number; lng: number } {
  const dLat = northM / 111_320.0;
  const dLng = eastM / (111_320.0 * Math.cos(toRadians(ORIGIN_LAT)));
  return { lat: ORIGIN_LAT + dLat, lng: ORIGIN_LNG + dLng };
}

function makeStart(distanceM: number, offsetM = 100.0, linkId = 'link-1'): CameraInfo {
  return {
    type: 'INTERVAL',
    speedLimit: 80,
    priority: 0,
    latitude: 31.0,
    longitude: 121.0,
    linkId,
    offsetM,
    distanceM,
    rawType: 5,
  };
}

function makeEnd(distanceM: number, offsetM = 1100.0, linkId = 'link-1'): CameraInfo {
  return {
    type: 'INTERVAL',
    speedLimit: 80,
    priority: 0,
    latitude: 31.01,
    longitude: 121.0,
    linkId,
    offsetM,
    distanceM,
    rawType: 9,
  };
}

describe('IntervalEngine & IntervalTracker', () => {
  it('pairs start and end on same link and cross-link using difference not sum', () => {
    const sameLink = IntervalTracker.update(
      createEmptyIntervalSnapshot(),
      [makeStart(500, 100, 'link-1'), makeEnd(1500, 1100, 'link-1')],
      10.0,
      0.0,
    );
    expect(sameLink.phase).toBe('APPROACH');
    expect(sameLink.distanceToStartM).toBeCloseTo(500.0, 2);
    expect(sameLink.lengthM).toBeCloseTo(1000.0, 2);

    const crossLink = IntervalTracker.update(
      createEmptyIntervalSnapshot(),
      [makeStart(500, 100, 'link-1'), makeEnd(1500, 1100, 'link-2')],
      10.0,
      0.0,
    );
    expect(crossLink.phase).toBe('APPROACH');
    expect(crossLink.lengthM).toBeCloseTo(1000.0, 2);
  });

  it('ignores passed end and exits inside even when behind-car start is farther away', () => {
    const paired = IntervalTracker.update(
      createEmptyIntervalSnapshot(),
      [
        makeEnd(50, 0, 'passed'),
        makeStart(500, 100, 's1'),
        makeEnd(1500, 1100, 'e1'),
      ],
      10.0,
      0.0,
    );
    expect(paired.phase).toBe('APPROACH');
    expect(paired.lengthM).toBeCloseTo(1000.0, 2);

    const inside: IntervalSnapshot = {
      phase: 'INSIDE',
      distanceToStartM: 0,
      traveledM: 950.0,
      elapsedS: 95.0,
      avgKmh: 36.0,
      lengthM: 1000.0,
      validSpeedS: 95.0,
    };
    const exited = IntervalTracker.update(inside, [makeStart(997), makeEnd(3)], 10.0, 1.0);
    expect(exited.phase).toBe('NONE');
  });

  it('tracks speedCoverage and gates reliable average at 70%', () => {
    let snap: IntervalSnapshot = {
      ...createEmptyIntervalSnapshot(),
      phase: 'INSIDE',
      lengthM: 1000.0,
    };
    snap = IntervalEngine.advance(snap, 20.0, 6.0, 1000.0, true);
    snap = IntervalEngine.advance(snap, 0.0, 4.0, 1000.0, false);
    // 6 / 10 = 60% < 70%
    expect(IntervalEngine.hasReliableAverage(snap)).toBe(false);

    snap = IntervalEngine.advance(snap, 20.0, 10.0, 1000.0, true);
    // 16 / 20 = 80% >= 70%
    expect(IntervalEngine.hasReliableAverage(snap)).toBe(true);
  });

  it('carryIntervalAcrossRefresh preserves accumulator while matching endpoint remains', () => {
    const startCam = makeStart(100, 100, 'link-1');
    const endCam = makeEnd(1100, 1100, 'link-1');
    const prev = {
      ...createEmptyRoadData(),
      cameras: [startCam, endCam],
      interval: {
        phase: 'INSIDE' as const,
        distanceToStartM: 0,
        traveledM: 400,
        elapsedS: 20,
        avgKmh: 72,
        lengthM: 1000,
        validSpeedS: 20,
      },
      isValid: true,
    };

    const nextSameSection = {
      ...createEmptyRoadData(),
      cameras: [makeEnd(600, 1100.5, 'link-1')],
      isValid: true,
    };
    expect(carryIntervalAcrossRefresh(prev, nextSameSection)).toEqual(prev.interval);

    const nextOtherRoad = {
      ...createEmptyRoadData(),
      cameras: [makeStart(200, 50, 'link-other')],
      isValid: true,
    };
    expect(carryIntervalAcrossRefresh(prev, nextOtherRoad).phase).toBe('NONE');
  });
});

describe('PassedCameraTracker', () => {
  function speedCamAt(eastM: number, northM = 0.0): CameraInfo {
    const { lat, lng } = gcjAt(eastM, northM);
    return {
      type: 'SPEED',
      rawType: 1,
      speedLimit: 60,
      priority: 0,
      distanceM: 0,
      linkId: '100',
      offsetM: 50,
      latitude: lat,
      longitude: lng,
    };
  }

  function tick(
    tracker: PassedCameraTracker,
    cameras: CameraInfo[],
    eastM: number,
    opts?: { northM?: number; speedMps?: number; bearingDeg?: number; hasBearing?: boolean; hasSpeed?: boolean },
  ): CameraInfo[] {
    const { lat: carLat, lng: carLng } = gcjAt(eastM, opts?.northM ?? 0.0);
    const measured = cameras.map((cam) => ({
      ...cam,
      distanceM: haversineM(carLat, carLng, cam.latitude, cam.longitude),
    }));
    return tracker.filterActive({
      cameras: measured,
      carLatGcj02: carLat,
      carLngGcj02: carLng,
      speedMps: opts?.speedMps ?? 12.0,
      hasSpeed: opts?.hasSpeed ?? true,
      bearingDeg: opts?.bearingDeg ?? 90.0,
      hasBearing: opts?.hasBearing ?? true,
    });
  }

  it('Path A: straight-line pass-through evicts camera 25m beyond closest approach', () => {
    const tracker = new PassedCameraTracker();
    const list = [speedCamAt(100.0)];

    expect(tick(tracker, list, 0.0)).toHaveLength(1);
    expect(tick(tracker, list, 60.0)).toHaveLength(1);
    expect(tick(tracker, list, 90.0)).toHaveLength(1);
    expect(tick(tracker, list, 110.0)).toHaveLength(1);
    expect(tick(tracker, list, 140.0)).toHaveLength(0);
  });

  it('Path B: rear-hemisphere receding evicts camera after 2 moving ticks', () => {
    const tracker = new PassedCameraTracker();
    const list = [speedCamAt(0.0)];

    expect(tick(tracker, list, 60.0)).toHaveLength(1);
    expect(tick(tracker, list, 75.0)).toHaveLength(1);
    expect(tick(tracker, list, 90.0)).toHaveLength(0);
  });

  it('never evicts when stationary or creeping (< 1.5 m/s)', () => {
    const tracker = new PassedCameraTracker();
    const list = [speedCamAt(10.0)];

    expect(tick(tracker, list, 0.0, { speedMps: 0.4 })).toHaveLength(1);
    expect(tick(tracker, list, 50.0, { speedMps: 0.8 })).toHaveLength(1);
    expect(tick(tracker, list, 80.0, { speedMps: 1.0 })).toHaveLength(1);
  });

  it('does not falsely evict ahead camera on curve/ramp', () => {
    const tracker = new PassedCameraTracker();
    const list = [speedCamAt(220.0, 40.0)];

    expect(tick(tracker, list, 0.0, { bearingDeg: 80.0 })).toHaveLength(1);
    expect(tick(tracker, list, 20.0, { bearingDeg: 120.0 })).toHaveLength(1);
    expect(tick(tracker, list, 40.0, { bearingDeg: 75.0 })).toHaveLength(1);
  });

  it('never evicts interval start (5) or end (9) cameras', () => {
    const tracker = new PassedCameraTracker();
    const sPos = gcjAt(20.0);
    const ePos = gcjAt(30.0);
    const list: CameraInfo[] = [
      { ...makeStart(0, 10, '1'), latitude: sPos.lat, longitude: sPos.lng },
      { ...makeEnd(0, 20, '2'), latitude: ePos.lat, longitude: ePos.lng },
    ];

    expect(tick(tracker, list, 0.0)).toHaveLength(2);
    expect(tick(tracker, list, 25.0)).toHaveLength(2);
    expect(tick(tracker, list, 80.0)).toHaveLength(2);
    expect(tick(tracker, list, 120.0)).toHaveLength(2);
  });

  it('sticky eviction survives immediate refresh and clears on reset', () => {
    const tracker = new PassedCameraTracker();
    const list = [speedCamAt(30.0)];

    tracker.onRefresh(list);
    expect(tick(tracker, list, 20.0)).toHaveLength(1);
    expect(tick(tracker, list, 70.0)).toHaveLength(0);

    tracker.onRefresh(list);
    expect(tick(tracker, list, 85.0)).toHaveLength(0);

    tracker.reset();
    expect(tick(tracker, list, 0.0)).toHaveLength(1);
  });
});
