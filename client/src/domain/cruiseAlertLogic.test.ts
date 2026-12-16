import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WEB_CRUISE_SETTINGS,
  buildCruiseUiState,
  intervalInsideLabel,
  isCruiseSevereAlertActive,
} from './cruiseUiState';
import {
  type GpsSample,
  type LocationStatus,
  type RoadData,
  createDefaultServiceStatus,
  createEmptyGpsSample,
  createEmptyIntervalSnapshot,
  createEmptyRoadData,
} from './models';
import { classifyOverspeed } from './overspeedDetector';
import { RoadDataMerger } from './roadDataMerger';

const goodStatus: LocationStatus = {
  tier: 'GOOD',
  hasPosition: true,
  cruiseData: true,
  speed: true,
  ageMs: 0,
  accuracyM: 5,
  source: 'GPS',
};

function gpsAt(speedKmh: number): GpsSample {
  return {
    ...createEmptyGpsSample(),
    latitude: 31.23,
    longitude: 121.47,
    speedMps: speedKmh / 3.6,
    accuracyM: 5,
    hasFix: true,
    hasSpeed: true,
    hasAccuracy: true,
  };
}

function buildState(road: RoadData, speedKmh: number, thresholdPct = 10) {
  return buildCruiseUiState({
    road,
    gps: gpsAt(speedKmh),
    status: goodStatus,
    settings: { ...DEFAULT_WEB_CRUISE_SETTINGS, thresholdPct },
    serviceStatus: createDefaultServiceStatus(),
  });
}

describe('Cruise alert separation & OverspeedDetector (Android v3.1.1 parity)', () => {
  it('road limit is informational only and never triggers red or severe glow without camera', () => {
    const state = buildState(
      { ...createEmptyRoadData(), speedLimit: 60, isValid: true },
      130.0,
    );
    expect(state.limit).toBe(60);
    expect(state.cameraAhead).toBe(false);
    expect(state.overSpeed).toBe('NORMAL');
    expect(isCruiseSevereAlertActive(state)).toBe(false);
  });

  it('point camera alert uses camera own limit even when speed is below road limit', () => {
    const road: RoadData = {
      ...createEmptyRoadData(),
      speedLimit: 80,
      cameraSpeedLimit: 60,
      cameraAhead: true,
      cameraType: 'SPEED',
      distanceToCameraM: 280.0,
      isValid: true,
    };

    const over = buildState(road, 64.0, 10);
    expect(over.limit).toBe(80);
    expect(over.cameraLimit).toBe(60);
    expect(over.overSpeed).toBe('OVER');
    expect(isCruiseSevereAlertActive(over)).toBe(false);

    const severe = buildState(road, 70.0, 10);
    expect(severe.limit).toBe(80);
    expect(severe.cameraLimit).toBe(60);
    expect(severe.overSpeed).toBe('SEVERE');
    expect(isCruiseSevereAlertActive(severe)).toBe(true);
  });

  it('camera without posted speed limit never falls back to road limit for alerting', () => {
    const road: RoadData = {
      ...createEmptyRoadData(),
      speedLimit: 60,
      cameraSpeedLimit: null,
      cameraAhead: true,
      cameraType: 'MOBILE',
      distanceToCameraM: 220.0,
      isValid: true,
    };

    const state = buildState(road, 110.0, 10);
    expect(state.limit).toBe(60);
    expect(state.cameraAhead).toBe(true);
    expect(state.cameraLimit).toBeNull();
    expect(state.overSpeed).toBe('UNKNOWN');
    expect(isCruiseSevereAlertActive(state)).toBe(false);
  });

  it('pure HTTP degradation after horizon expires hides road sign and alerts on camera limit', () => {
    const expiredHorizon: RoadData = {
      ...createEmptyRoadData(),
      speedLimit: 100,
      timestampMs: 500,
      isValid: false,
    };
    const httpOnly: RoadData = {
      ...createEmptyRoadData(),
      speedLimit: null,
      cameraSpeedLimit: 60,
      cameras: [
        {
          type: 'SPEED',
          speedLimit: 60,
          priority: 0,
          latitude: 31.23,
          longitude: 121.47,
          linkId: '1',
          offsetM: 0,
          distanceM: 300.0,
          rawType: 1,
        },
      ],
      cameraAhead: true,
      cameraType: 'SPEED',
      distanceToCameraM: 300.0,
      timestampMs: 400,
      isValid: true,
    };
    const merged = RoadDataMerger.merge(expiredHorizon, httpOnly);
    expect(merged.timestampMs).toBe(400);
    expect(merged.speedLimit).toBeNull();

    const over = buildState(merged, 65.0, 10);
    expect(over.limit).toBeNull();
    expect(over.cameraAhead).toBe(true);
    expect(over.cameraLimit).toBe(60);
    expect(over.overSpeed).toBe('OVER');
    expect(isCruiseSevereAlertActive(over)).toBe(false);

    const severe = buildState(merged, 72.0, 10);
    expect(severe.limit).toBeNull();
    expect(severe.cameraLimit).toBe(60);
    expect(severe.overSpeed).toBe('SEVERE');
    expect(isCruiseSevereAlertActive(severe)).toBe(true);
  });

  it('pure HTTP interval inside drives instant steady red and average severe edge glow', () => {
    const httpInterval: RoadData = {
      ...createEmptyRoadData(),
      speedLimit: null,
      interval: {
        phase: 'INSIDE',
        distanceToStartM: 0,
        lengthM: 3_000.0,
        traveledM: 1_500.0,
        elapsedS: 60.0,
        validSpeedS: 54.0, // 90% >= 70%
        avgKmh: 92.0,
      },
      intervalSpeedLimit: 80,
      isValid: true,
    };
    const merged = RoadDataMerger.merge(createEmptyRoadData(), httpInterval);

    const severeAvg = buildState(merged, 95.0, 10);
    expect(severeAvg.limit).toBeNull();
    expect(severeAvg.cameraLimit).toBe(80);
    expect(severeAvg.intervalLimit).toBe(80);
    expect(severeAvg.overSpeed).toBe('OVER');
    expect(severeAvg.intervalAvgVisible).toBe(true);
    expect(severeAvg.intervalAvg).toBe('SEVERE');
    expect(isCruiseSevereAlertActive(severeAvg)).toBe(true);

    // Low speed coverage (< 70%) hides average circle and suppresses average severe edge glow
    const lowCoverage = buildState(
      {
        ...merged,
        interval: { ...merged.interval, validSpeedS: 30.0 },
      },
      95.0,
      10,
    );
    expect(lowCoverage.intervalAvgVisible).toBe(false);
    expect(lowCoverage.overSpeed).toBe('OVER');
    expect(isCruiseSevereAlertActive(lowCoverage)).toBe(false);
  });

  it('interval without own speed limit never borrows road limit for alerting', () => {
    const road: RoadData = {
      ...createEmptyRoadData(),
      speedLimit: 80,
      interval: {
        phase: 'INSIDE',
        distanceToStartM: 0,
        lengthM: 2_000.0,
        traveledM: 800.0,
        elapsedS: 40.0,
        validSpeedS: 40.0,
        avgKmh: 110.0,
      },
      intervalSpeedLimit: null,
      isValid: true,
    };
    const state = buildState(road, 115.0, 10);
    expect(state.limit).toBe(80);
    expect(state.intervalLimit).toBeNull();
    expect(state.overSpeed).toBe('UNKNOWN');
    expect(state.intervalAvg).toBe('NORMAL');
    expect(isCruiseSevereAlertActive(state)).toBe(false);
  });

  it('approaching HTTP interval within 800m still surfaces when horizon camera is farther than 800m', () => {
    const horizonFarCam: RoadData = {
      ...createEmptyRoadData(),
      speedLimit: 100,
      cameras: [
        {
          type: 'SPEED',
          speedLimit: 100,
          priority: 0,
          latitude: 31.24,
          longitude: 121.48,
          linkId: '2',
          offsetM: 0,
          distanceM: 1_200.0,
          rawType: 1,
        },
      ],
      cameraAhead: true,
      cameraType: 'SPEED',
      distanceToCameraM: 1_200.0,
      cameraSpeedLimit: 100,
      isValid: true,
    };
    const httpApproachingInterval: RoadData = {
      ...createEmptyRoadData(),
      interval: {
        ...createEmptyIntervalSnapshot(),
        phase: 'APPROACH',
        distanceToStartM: 450.0,
      },
      intervalSpeedLimit: 80,
      isValid: true,
    };

    const merged = RoadDataMerger.merge(horizonFarCam, httpApproachingInterval);
    const state = buildState(merged, 92.0, 10);
    expect(state.limit).toBe(100);
    expect(state.cameraAhead).toBe(true);
    expect(state.cameraType).toBe('INTERVAL');
    expect(state.cameraLabel).toBe('进入区间测速');
    expect(state.cameraLimit).toBe(80);
    expect(state.overSpeed).toBe('SEVERE');
    expect(isCruiseSevereAlertActive(state)).toBe(true);
  });

  it('classifyOverspeed matches boundary threshold rules', () => {
    expect(classifyOverspeed(120, null, true, 'NONE', 10)).toBe('UNKNOWN');
    expect(classifyOverspeed(120, 60, false, 'NONE', 10)).toBe('NORMAL');
    expect(classifyOverspeed(60, 60, true, 'NONE', 10)).toBe('NORMAL');
    expect(classifyOverspeed(66, 60, true, 'NONE', 10)).toBe('OVER');
    expect(classifyOverspeed(66.1, 60, true, 'NONE', 10)).toBe('SEVERE');
    expect(classifyOverspeed(100, 60, true, 'INSIDE', 10)).toBe('OVER');
  });

  it('shows 区间测速 while remaining > 500m inside interval and switches to 区间测速结束 at <= 500m', () => {
    expect(intervalInsideLabel(1500)).toBe('区间测速');
    expect(intervalInsideLabel(500.1)).toBe('区间测速');
    expect(intervalInsideLabel(500)).toBe('区间测速结束');
    expect(intervalInsideLabel(120)).toBe('区间测速结束');

    const baseInterval: RoadData = {
      ...createEmptyRoadData(),
      interval: {
        phase: 'INSIDE',
        distanceToStartM: 0,
        lengthM: 3_000.0,
        traveledM: 1_200.0, // remaining 1800m > 500m
        elapsedS: 50.0,
        validSpeedS: 50.0,
        avgKmh: 76.0,
      },
      intervalSpeedLimit: 80,
      isValid: true,
    };
    const midState = buildState(baseInterval, 78.0, 10);
    expect(midState.cameraLabel).toBe('区间测速');
    expect(midState.cameraDistText).toBe('1.8km');

    const nearEndState = buildState(
      {
        ...baseInterval,
        interval: { ...baseInterval.interval, traveledM: 2_550.0 }, // remaining 450m <= 500m
      },
      78.0,
      10,
    );
    expect(nearEndState.cameraLabel).toBe('区间测速结束');
    expect(nearEndState.cameraDistText).toBe('450m');
  });

  it('RoadDataMerger.connectionStatus prioritizes ONLINE > CONNECTING > OFFLINE', () => {
    expect(RoadDataMerger.connectionStatus('OFFLINE', 'ONLINE')).toBe('ONLINE');
    expect(RoadDataMerger.connectionStatus('CONNECTING', 'OFFLINE')).toBe('CONNECTING');
    expect(RoadDataMerger.connectionStatus('OFFLINE', 'OFFLINE')).toBe('OFFLINE');
  });
});
