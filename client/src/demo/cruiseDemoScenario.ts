import {
  type CruiseUiState,
  DEFAULT_WEB_CRUISE_SETTINGS,
  intervalInsideLabel,
  isCruiseSevereAlertActive,
} from '../domain/cruiseUiState';
import { formatDistance } from '../domain/distanceFormat';
import { IntervalEngine } from '../domain/intervalEngine';
import {
  type CameraType,
  type IntervalSnapshot,
  type Lane,
  type OverSpeedState,
  type TrafficLightInfo,
  createDefaultServiceStatus,
  createEmptyIntervalSnapshot,
  intervalRemainingM,
} from '../domain/models';
import { classifyOverspeed } from '../domain/overspeedDetector';

export interface CruiseDemoStep {
  id: string;
  stageNumber: number;
  title: string;
  durationMs: number;
}

export interface CruiseDemoFrame {
  stepIndex: number;
  step: CruiseDemoStep;
  stepProgress: number;
  totalProgress: number;
  finished: boolean;
  uiState: CruiseUiState;
  severeAlertActive: boolean;
}

const ROAD_LIMIT_KMH = 80;
const POINT_CAM_LIMIT_KMH = 60;
const INTERVAL_LIMIT_KMH = 80;
const INTERVAL_LENGTH_M = 3_000.0;

export const CRUISE_DEMO_STEPS: readonly CruiseDemoStep[] = [
  { id: 'searching_to_live', stageNumber: 1, title: '搜星占位 → 车速与限速点亮', durationMs: 4_800 },
  { id: 'plain_overspeed', stageNumber: 2, title: '普通路段超速（无电子眼）', durationMs: 4_500 },
  { id: 'point_camera_over', stageNumber: 3, title: '单点电子眼 · 轻度超速', durationMs: 5_000 },
  { id: 'point_camera_severe', stageNumber: 4, title: '单点电子眼 · 严重超速', durationMs: 5_500 },
  { id: 'single_light_flip', stageNumber: 5, title: '单方向红绿灯翻相 · 巡航车道', durationMs: 5_500 },
  { id: 'limit40_multi_light', stageNumber: 6, title: '限速 40 · 多方向红绿灯与组合车道', durationMs: 5_500 },
  { id: 'interval_approach', stageNumber: 7, title: '进入区间测速前', durationMs: 4_500 },
  { id: 'interval_inside_normal', stageNumber: 8, title: '区间测速中 · 均速正常', durationMs: 4_000 },
  { id: 'interval_inside_over', stageNumber: 8, title: '区间测速中 · 均速轻度超速', durationMs: 4_000 },
  { id: 'interval_inside_severe', stageNumber: 8, title: '区间测速中 · 均速严重超速', durationMs: 4_500 },
  { id: 'max_density_concurrent', stageNumber: 9, title: '并发排布（均速 + 车道 + 多灯 + 胶囊）', durationMs: 6_000 },
  { id: 'interval_exit_clean', stageNumber: 10, title: '高速 120 限速 · 退场', durationMs: 4_200 },
];

export const CRUISE_DEMO_TOTAL_DURATION_MS = CRUISE_DEMO_STEPS.reduce(
  (sum, s) => sum + s.durationMs,
  0,
);

export function demoStepStartMs(index: number): number {
  const clamped = Math.max(0, Math.min(CRUISE_DEMO_STEPS.length - 1, index));
  let acc = 0;
  for (let i = 0; i < clamped; i++) {
    acc += CRUISE_DEMO_STEPS[i].durationMs;
  }
  return acc;
}

export function demoStepIndexAt(elapsedMs: number): number {
  const clamped = Math.max(0, Math.min(CRUISE_DEMO_TOTAL_DURATION_MS, elapsedMs));
  let acc = 0;
  for (let i = 0; i < CRUISE_DEMO_STEPS.length; i++) {
    const end = acc + CRUISE_DEMO_STEPS[i].durationMs;
    if (clamped < end || i === CRUISE_DEMO_STEPS.length - 1) return i;
    acc = end;
  }
  return CRUISE_DEMO_STEPS.length - 1;
}

export function demoMildOverSpeed(limit: number, thresholdPct: number): number {
  if (thresholdPct <= 0) return limit + 1;
  const severeEdge = Math.floor(limit * (1.0 + thresholdPct / 100.0));
  const mid = Math.round((limit + severeEdge) / 2.0);
  return Math.max(limit + 1, Math.min(Math.max(limit + 1, severeEdge), mid));
}

export function demoSevereOverSpeed(limit: number, thresholdPct: number): number {
  return Math.floor(limit * (1.0 + thresholdPct / 100.0)) + 4;
}

function lerp(start: number, end: number, fraction: number): number {
  const f = Math.max(0, Math.min(1, fraction));
  return start + (end - start) * f;
}

function multiDirectionLight(anchorEpochMs: number): TrafficLightInfo {
  return {
    distanceM: 160.0,
    timestampMs: anchorEpochMs,
    phases: [],
    directions: [
      {
        flow: 'STRAIGHT',
        phases: [
          { state: 'RED', countdownSec: 18, periodSec: 18 },
          { state: 'GREEN', countdownSec: 24, periodSec: 24 },
        ],
      },
      {
        flow: 'LEFT',
        phases: [
          { state: 'GREEN', countdownSec: 11, periodSec: 11 },
          { state: 'YELLOW', countdownSec: 3, periodSec: 3 },
          { state: 'RED', countdownSec: 26, periodSec: 26 },
        ],
      },
      {
        flow: 'RIGHT',
        phases: [{ state: 'FLASHING_YELLOW', countdownSec: 60, periodSec: 60 }],
      },
    ],
  };
}

/**
 * 1:1 port of Android CruiseDemoScenario.kt (10-stage timeline, including cruise lanes).
 * Drives production classifyOverspeed, IntervalEngine, formatDistance, and isCruiseSevereAlertActive.
 */
export function buildCruiseDemoFrame(
  elapsedMs: number,
  thresholdPct: number,
  stepAnchorEpochMs = 1_700_000_000_000,
): CruiseDemoFrame {
  const clampedMs = Math.max(0, Math.min(CRUISE_DEMO_TOTAL_DURATION_MS, elapsedMs));
  const finished = elapsedMs >= CRUISE_DEMO_TOTAL_DURATION_MS;
  const stepIndex = demoStepIndexAt(clampedMs);
  const step = CRUISE_DEMO_STEPS[stepIndex];
  const localMs = Math.max(0, Math.min(step.durationMs, clampedMs - demoStepStartMs(stepIndex)));
  const p = step.durationMs > 0 ? localMs / step.durationMs : 1;
  const totalProgress =
    CRUISE_DEMO_TOTAL_DURATION_MS > 0 ? clampedMs / CRUISE_DEMO_TOTAL_DURATION_MS : 1;

  const mildCamera = demoMildOverSpeed(POINT_CAM_LIMIT_KMH, thresholdPct);
  const severeCamera = demoSevereOverSpeed(POINT_CAM_LIMIT_KMH, thresholdPct);
  const severeRoad = demoSevereOverSpeed(ROAD_LIMIT_KMH, thresholdPct);
  const mildInterval = demoMildOverSpeed(INTERVAL_LIMIT_KMH, thresholdPct);
  const severeInterval = demoSevereOverSpeed(INTERVAL_LIMIT_KMH, thresholdPct);

  let showSpeed = true;
  let speedKmh = 62;
  let roadLimit: number | null = ROAD_LIMIT_KMH;
  let cameraAhead = false;
  let cameraType: CameraType = 'OTHER';
  let cameraDistText = '';
  let cameraLabel = '';
  let cameraLimit: number | null = null;
  let lanes: Lane[] = [];
  let trafficLight: TrafficLightInfo | null = null;
  let interval: IntervalSnapshot = createEmptyIntervalSnapshot();
  let intervalLimit: number | null = null;
  let intervalAvgVisible = false;

  switch (step.id) {
    case 'searching_to_live':
      if (p < 0.45) {
        showSpeed = false;
        speedKmh = 0;
        roadLimit = null;
      } else {
        showSpeed = true;
        speedKmh = 52;
        roadLimit = 60;
      }
      break;
    case 'plain_overspeed':
      speedKmh = severeRoad;
      roadLimit = ROAD_LIMIT_KMH;
      break;
    case 'point_camera_over':
      speedKmh = mildCamera;
      cameraAhead = true;
      cameraType = 'SPEED';
      cameraDistText = formatDistance(lerp(720, 460, p));
      cameraLabel = '测速拍照';
      cameraLimit = POINT_CAM_LIMIT_KMH;
      break;
    case 'point_camera_severe':
      speedKmh = severeCamera;
      cameraAhead = true;
      cameraType = 'SPEED';
      cameraDistText = formatDistance(lerp(440, 110, p));
      cameraLabel = '测速拍照';
      cameraLimit = POINT_CAM_LIMIT_KMH;
      break;
    case 'single_light_flip':
      speedKmh = 54;
      lanes = [
        { directions: ['LEFT'] },
        { directions: ['STRAIGHT'] },
        { directions: ['STRAIGHT', 'RIGHT'] },
      ];
      trafficLight = {
        distanceM: 140.0,
        timestampMs: stepAnchorEpochMs,
        phases: [
          { state: 'GREEN', countdownSec: 2, periodSec: 2 },
          { state: 'YELLOW', countdownSec: 2, periodSec: 2 },
          { state: 'RED', countdownSec: 25, periodSec: 25 },
        ],
        directions: [],
      };
      break;
    case 'limit40_multi_light':
      speedKmh = 38;
      roadLimit = 40;
      lanes = [
        { directions: ['UTURN'] },
        { directions: ['LEFT'] },
        { directions: ['LEFT', 'STRAIGHT', 'RIGHT'] },
        { directions: ['RIGHT'] },
      ];
      trafficLight = multiDirectionLight(stepAnchorEpochMs);
      break;
    case 'interval_approach': {
      speedKmh = 78;
      const distStart = lerp(680, 140, p);
      interval = {
        ...createEmptyIntervalSnapshot(),
        phase: 'APPROACH',
        distanceToStartM: distStart,
      };
      intervalLimit = INTERVAL_LIMIT_KMH;
      cameraAhead = true;
      cameraType = 'INTERVAL';
      cameraLabel = '进入区间测速';
      cameraDistText = formatDistance(distStart);
      cameraLimit = INTERVAL_LIMIT_KMH;
      break;
    }
    case 'interval_inside_normal': {
      speedKmh = 76;
      const traveled = lerp(250, 1_050, p);
      interval = {
        phase: 'INSIDE',
        distanceToStartM: 0,
        traveledM: traveled,
        elapsedS: 45,
        validSpeedS: 45,
        avgKmh: 75,
        lengthM: INTERVAL_LENGTH_M,
      };
      intervalLimit = INTERVAL_LIMIT_KMH;
      intervalAvgVisible = true;
      cameraAhead = true;
      cameraType = 'INTERVAL';
      cameraLabel = intervalInsideLabel(intervalRemainingM(interval));
      cameraDistText = formatDistance(intervalRemainingM(interval));
      cameraLimit = INTERVAL_LIMIT_KMH;
      break;
    }
    case 'interval_inside_over': {
      speedKmh = mildInterval;
      const traveled = lerp(1_050, 1_850, p);
      interval = {
        phase: 'INSIDE',
        distanceToStartM: 0,
        traveledM: traveled,
        elapsedS: 80,
        validSpeedS: 80,
        avgKmh: mildInterval,
        lengthM: INTERVAL_LENGTH_M,
      };
      intervalLimit = INTERVAL_LIMIT_KMH;
      intervalAvgVisible = true;
      cameraAhead = true;
      cameraType = 'INTERVAL';
      cameraLabel = intervalInsideLabel(intervalRemainingM(interval));
      cameraDistText = formatDistance(intervalRemainingM(interval));
      cameraLimit = INTERVAL_LIMIT_KMH;
      break;
    }
    case 'interval_inside_severe': {
      speedKmh = 76;
      const traveled = lerp(1_850, 2_500, p);
      interval = {
        phase: 'INSIDE',
        distanceToStartM: 0,
        traveledM: traveled,
        elapsedS: 115,
        validSpeedS: 115,
        avgKmh: severeInterval,
        lengthM: INTERVAL_LENGTH_M,
      };
      intervalLimit = INTERVAL_LIMIT_KMH;
      intervalAvgVisible = true;
      cameraAhead = true;
      cameraType = 'INTERVAL';
      cameraLabel = intervalInsideLabel(intervalRemainingM(interval));
      cameraDistText = formatDistance(intervalRemainingM(interval));
      cameraLimit = INTERVAL_LIMIT_KMH;
      break;
    }
    case 'max_density_concurrent': {
      speedKmh = severeRoad;
      const traveled = lerp(2_520, 2_860, p);
      interval = {
        phase: 'INSIDE',
        distanceToStartM: 0,
        traveledM: traveled,
        elapsedS: 132,
        validSpeedS: 132,
        avgKmh: severeInterval,
        lengthM: INTERVAL_LENGTH_M,
      };
      intervalLimit = INTERVAL_LIMIT_KMH;
      intervalAvgVisible = true;
      cameraAhead = true;
      cameraType = 'INTERVAL';
      cameraLabel = intervalInsideLabel(intervalRemainingM(interval));
      cameraDistText = formatDistance(intervalRemainingM(interval));
      cameraLimit = INTERVAL_LIMIT_KMH;
      lanes = [
        { directions: ['LEFT'] },
        { directions: ['STRAIGHT'] },
        { directions: ['STRAIGHT'] },
        { directions: ['RIGHT'] },
      ];
      trafficLight = multiDirectionLight(stepAnchorEpochMs);
      break;
    }
    case 'interval_exit_clean':
      speedKmh = 108;
      roadLimit = 120;
      break;
  }

  const enforcementLimit =
    interval.phase === 'INSIDE'
      ? intervalLimit
      : interval.phase === 'APPROACH' && cameraType === 'INTERVAL'
        ? intervalLimit
        : cameraAhead
          ? cameraLimit
          : null;

  const overSpeed: OverSpeedState =
    !showSpeed || !cameraAhead
      ? 'NORMAL'
      : classifyOverspeed(speedKmh, enforcementLimit, true, interval.phase, thresholdPct);

  const intervalAvg: OverSpeedState = intervalAvgVisible
    ? IntervalEngine.averageState(interval.avgKmh, intervalLimit, thresholdPct)
    : 'NORMAL';

  const uiState: CruiseUiState = {
    speedKmh,
    limit: roadLimit,
    overSpeed,
    cameraAhead,
    cameraType,
    cameraDistText,
    cameraLabel,
    cameraLimit,
    lanes,
    trafficLight,
    interval,
    intervalLimit,
    intervalAvg,
    intervalAvgVisible,
    thresholdPct,
    keepScreenOn: DEFAULT_WEB_CRUISE_SETTINGS.keepScreenOn,
    appearanceMode: DEFAULT_WEB_CRUISE_SETTINGS.appearanceMode,
    hasPosition: true,
    showCruiseData: showSpeed,
    showSpeed,
    locationTier: showSpeed ? 'GOOD' : 'NONE',
    locationAccuracyM: 5,
    latitude: 31.23,
    longitude: 121.47,
    serviceStatus: createDefaultServiceStatus(),
  };

  return {
    stepIndex,
    step,
    stepProgress: p,
    totalProgress,
    finished,
    uiState,
    severeAlertActive: showSpeed && isCruiseSevereAlertActive(uiState),
  };
}
