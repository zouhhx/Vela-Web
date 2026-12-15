import {
  type GnssFix,
  TEST_MODES,
  type TestModeId,
  type TestModeSpec,
  type TestQuality,
  type TestRecord,
  type TestSample,
  gnssFixSpeedKmh,
  hasSegmentsMode,
  isDistanceMode,
  isRollingMode,
  isStationaryMode,
  testSampleSpeedKmh,
} from './models';
import { PerformanceCalculator } from './performanceCalculator';

export type SessionState =
  | 'WAITING_STANDSTILL'
  | 'WAITING_LAUNCH'
  | 'WAITING_ROLL_START'
  | 'RUNNING'
  | 'FINISH_PENDING'
  | 'FINISHED'
  | 'INVALID';

export interface SessionListener {
  onSessionUpdated?: () => void;
  onTestFinished?: (record: TestRecord | null) => void;
}

/** Casual low-speed pull threshold (< 40 km/h silently re-arms without polluting history). */
export const AUTO_REARM_PEAK_KMH = 40.0;

export function shouldSilentRearm(params: {
  wasManualCancel: boolean;
  record: TestRecord | null;
  peakKmh: number;
}): boolean {
  if (params.record?.valid) return false;
  return (
    params.wasManualCancel ||
    params.record === null ||
    params.peakKmh < AUTO_REARM_PEAK_KMH
  );
}

const STANDSTILL_KMH = 0.8;
const LAUNCH_KMH = 1.0;
const STANDSTILL_HOLD_MS = 2_000;
const MAX_GAP_MS = 2_500;
const PRE_ROLL_MS = 6_000;
const STORED_PRE_ROLL_MS = 4_000;
const ACCEL_SUSTAIN_MS = 150;
const ACCEL_CONFIRM_MS = 2_000;
const ACCEL_THRESHOLD_MPS2 = 1.2;
const GYRO_MAX_RAD_S = 0.8;
const FINISH_CONFIRM_MAX_DROP_KMH = 12.0;
const MAX_FINISH_CROSSING_ACCEL_MPS2 = 25.0;

/**
 * 1:1 port of Android ZeroHundredSession.java.
 *
 * Keeps t0 strictly in the GNSS clock domain so GNSS pipeline latency cancels out with tEnd.
 * Accelerometer only flags a launch candidate validated by GNSS; it never shifts t0 or ends a run.
 */
export class ZeroHundredSession {
  private readonly roll: GnssFix[] = [];
  private readonly samples: TestSample[] = [];
  private readonly listener: SessionListener | null;
  private readonly modeSpec: TestModeSpec;
  private readonly nowWallMs: () => number;

  private state: SessionState;
  private assistEnabled = false;
  private forcedStart = false;
  private startConfirmed = false;

  private stationarySinceMs = 0;
  private stationaryCount = 0;
  private lastFixMs = 0;
  private lastSpeedKmh = 0;

  private t0Ms = 0;
  private tEndMs = 0;
  private startWallMs = 0;
  private endWallMs = 0;
  private finishCandidateFixMs = 0;
  private finishCandidateTEndMs = 0;
  private finishCandidateWallMs = 0;
  private maxRunSpeedKmh = 0;
  private endSpeedKmhAtFinish = Number.NaN;

  private distanceAtLastSample = 0;
  private distanceSampleTMs = 0;
  private distanceSampleSpeedMps = 0;

  private accelSustainStartMs = 0;
  private assistCandidateActive = false;
  private assistCandidateMs = 0;
  private assistDeadlineMs = 0;
  private assistPeak = 0;
  private assistTriggeredEver = false;
  private assistValidated = false;
  private assistLeadMs = 0;
  private assistRejected = 0;
  private assistSensorMissing = false;

  private invalidReason = '';
  private quality: TestQuality = 'INSUFFICIENT';

  constructor(
    listener: SessionListener | null = null,
    mode: TestModeId = 'ZERO_100',
    nowWallMs: () => number = () => Date.now(),
  ) {
    this.listener = listener;
    this.modeSpec = TEST_MODES[mode] ?? TEST_MODES.ZERO_100;
    this.nowWallMs = nowWallMs;
    this.state = isRollingMode(this.modeSpec) ? 'WAITING_ROLL_START' : 'WAITING_STANDSTILL';
  }

  getMode(): TestModeSpec {
    return this.modeSpec;
  }

  getState(): SessionState {
    return this.state;
  }

  isAssistEnabled(): boolean {
    return this.assistEnabled;
  }

  setAssistEnabled(enabled: boolean): void {
    if (isRollingMode(this.modeSpec)) {
      this.assistEnabled = false;
      return;
    }
    if (this.state === 'RUNNING' || this.state === 'FINISH_PENDING') return;
    this.assistEnabled = enabled;
    if (!enabled) {
      this.accelSustainStartMs = 0;
      this.assistCandidateActive = false;
      this.assistDeadlineMs = 0;
    }
    this.notifyUpdate();
  }

  isForcedStart(): boolean {
    return this.forcedStart;
  }

  setForcedStart(forcedStart: boolean): void {
    this.forcedStart = forcedStart;
  }

  isRunningLike(): boolean {
    return this.state === 'RUNNING' || this.state === 'FINISH_PENDING';
  }

  isFinishedLike(): boolean {
    return this.state === 'FINISHED' || this.state === 'INVALID';
  }

  hasStarted(): boolean {
    return this.t0Ms > 0;
  }

  getT0Ms(): number {
    return this.t0Ms;
  }

  getTEndMs(): number {
    return this.tEndMs;
  }

  getStartWallMs(): number {
    return this.startWallMs;
  }

  getLastSpeedKmh(): number {
    return this.lastSpeedKmh;
  }

  getMaxRunSpeedKmh(): number {
    return this.maxRunSpeedKmh;
  }

  /**
   * Live interpolated 0-60 km/h crossing time (ms) during or after a 0-100 run.
   * Returns NaN until raw GNSS speed has crossed 60 km/h.
   */
  getCrossing60Ms(): number {
    if (this.t0Ms <= 0 || this.modeSpec.id !== 'ZERO_100' || this.maxRunSpeedKmh < 60.0) {
      return Number.NaN;
    }
    const c = PerformanceCalculator.crossing(this.samples, 60.0);
    return c !== null && c.tMs > 0.0 ? c.tMs : Number.NaN;
  }

  getEndSpeedKmh(): number {
    return isDistanceMode(this.modeSpec) && Number.isFinite(this.endSpeedKmhAtFinish)
      ? this.endSpeedKmhAtFinish
      : this.modeSpec.endKmh;
  }

  getInvalidReason(): string {
    return this.invalidReason;
  }

  getQuality(): TestQuality {
    return this.quality;
  }

  isAssistTriggeredEver(): boolean {
    return this.assistTriggeredEver;
  }

  isAssistValidated(): boolean {
    return this.assistValidated;
  }

  getAssistLeadMs(): number {
    return this.assistLeadMs;
  }

  getAssistRejected(): number {
    return this.assistRejected;
  }

  isAssistSensorMissing(): boolean {
    return this.assistSensorMissing;
  }

  setAssistSensorMissing(missing: boolean): void {
    this.assistSensorMissing = missing;
  }

  getSamples(): readonly TestSample[] {
    return this.samples;
  }

  getGpsRateHz(): number {
    const end =
      this.tEndMs > 0
        ? this.tEndMs - this.t0Ms
        : this.lastFixMs > 0 && this.t0Ms > 0
          ? this.lastFixMs - this.t0Ms
          : 0.0;
    if (end <= 0.0) return 0.0;
    return PerformanceCalculator.gpsRateHz(this.samples, 0.0, end);
  }

  getSampleCount(): number {
    return this.samples.length;
  }

  getElapsedMs(nowElapsedMs: number): number {
    if (this.t0Ms <= 0) return 0.0;
    if (
      this.tEndMs > 0 &&
      (this.state === 'FINISH_PENDING' ||
        this.state === 'FINISHED' ||
        this.state === 'INVALID')
    ) {
      return this.tEndMs - this.t0Ms;
    }
    if (this.state === 'RUNNING') {
      return Math.max(0, nowElapsedMs - this.t0Ms);
    }
    if (this.state === 'INVALID') {
      return Math.max(0, this.lastFixMs - this.t0Ms);
    }
    return 0.0;
  }

  onGnssFix(fix: GnssFix | null | undefined): void {
    if (!fix || fix.elapsedMs <= 0) return;
    if (this.lastFixMs > 0 && fix.elapsedMs <= this.lastFixMs) return;

    const kmh = gnssFixSpeedKmh(fix);
    if (!Number.isFinite(kmh) || kmh < 0.0) return;

    if (
      fix.accuracyM > 50.0 ||
      (Number.isFinite(fix.speedAccuracyMps) && fix.speedAccuracyMps > 5.0)
    ) {
      this.addToRoll(fix);
      this.lastFixMs = fix.elapsedMs;
      this.lastSpeedKmh = kmh;
      if (this.state === 'RUNNING' || this.state === 'FINISH_PENDING') {
        this.addSample(fix, Math.round(fix.elapsedMs - this.t0Ms));
        this.invalidate('定位误差过大');
      } else {
        this.stationarySinceMs = 0;
        this.stationaryCount = 0;
        this.notifyUpdate();
      }
      return;
    }

    const gapMs = this.lastFixMs === 0 ? 0 : fix.elapsedMs - this.lastFixMs;
    this.addToRoll(fix);
    this.lastSpeedKmh = kmh;

    switch (this.state) {
      case 'WAITING_STANDSTILL':
      case 'WAITING_LAUNCH':
        this.handleStationaryWaiting(fix, kmh, gapMs);
        break;
      case 'WAITING_ROLL_START':
        this.handleRollingWaiting(fix, kmh, gapMs);
        break;
      case 'RUNNING':
        this.handleRunning(fix, kmh, gapMs);
        break;
      case 'FINISH_PENDING':
        this.handleFinishPending(fix, kmh, gapMs);
        break;
      default:
        break;
    }

    this.lastFixMs = fix.elapsedMs;
  }

  onAccel(linearMagnitude: number, gyroMagnitude: number, eventMs: number): void {
    if (
      !this.assistEnabled ||
      !isStationaryMode(this.modeSpec) ||
      this.state !== 'WAITING_LAUNCH'
    ) {
      return;
    }

    if (linearMagnitude >= ACCEL_THRESHOLD_MPS2 && gyroMagnitude <= GYRO_MAX_RAD_S) {
      if (this.accelSustainStartMs === 0) this.accelSustainStartMs = eventMs;
      if (eventMs - this.accelSustainStartMs >= ACCEL_SUSTAIN_MS) {
        if (!this.assistCandidateActive) {
          this.assistCandidateActive = true;
          this.assistCandidateMs = eventMs;
          this.assistDeadlineMs = eventMs + ACCEL_CONFIRM_MS;
          this.assistTriggeredEver = true;
          this.notifyUpdate();
        }
        if (linearMagnitude > this.assistPeak) this.assistPeak = linearMagnitude;
      }
    } else {
      this.accelSustainStartMs = 0;
    }
  }

  tick(nowElapsedMs: number): void {
    if (
      this.state === 'WAITING_LAUNCH' &&
      this.assistCandidateActive &&
      nowElapsedMs > this.assistDeadlineMs
    ) {
      this.assistCandidateActive = false;
      this.assistDeadlineMs = 0;
      this.accelSustainStartMs = 0;
      this.assistRejected++;
      this.notifyUpdate();
    }

    if (
      this.state === 'RUNNING' &&
      this.lastFixMs > 0 &&
      nowElapsedMs - this.lastFixMs > MAX_GAP_MS
    ) {
      this.invalidate('GPS 中断');
      return;
    }

    if (
      this.state === 'FINISH_PENDING' &&
      this.finishCandidateFixMs > 0 &&
      nowElapsedMs - this.finishCandidateFixMs > MAX_GAP_MS
    ) {
      this.invalidate('终点确认超时');
      return;
    }

    if (
      this.state === 'RUNNING' &&
      this.t0Ms > 0 &&
      nowElapsedMs - this.t0Ms > this.modeSpec.timeoutMs
    ) {
      this.invalidate('超时');
    }
  }

  cancel(): void {
    if (this.state === 'RUNNING' || this.state === 'FINISH_PENDING') {
      this.invalidate('已取消');
    } else {
      this.reset();
    }
  }

  stopAndInvalidate(): void {
    if (this.state === 'RUNNING' || this.state === 'FINISH_PENDING') {
      this.invalidate('退到后台，已中止');
    }
  }

  reset(): void {
    this.state = isRollingMode(this.modeSpec) ? 'WAITING_ROLL_START' : 'WAITING_STANDSTILL';
    this.assistCandidateActive = false;
    this.assistTriggeredEver = false;
    this.assistValidated = false;
    this.assistLeadMs = 0;
    this.assistRejected = 0;
    this.assistPeak = 0;
    this.accelSustainStartMs = 0;
    this.assistDeadlineMs = 0;
    this.stationarySinceMs = 0;
    this.stationaryCount = 0;
    this.lastFixMs = 0;
    this.lastSpeedKmh = 0;
    this.t0Ms = 0;
    this.tEndMs = 0;
    this.startWallMs = 0;
    this.endWallMs = 0;
    this.finishCandidateFixMs = 0;
    this.finishCandidateTEndMs = 0;
    this.finishCandidateWallMs = 0;
    this.maxRunSpeedKmh = 0;
    this.endSpeedKmhAtFinish = Number.NaN;
    this.distanceAtLastSample = 0;
    this.distanceSampleTMs = 0;
    this.distanceSampleSpeedMps = 0;
    this.startConfirmed = false;
    this.invalidReason = '';
    this.quality = 'INSUFFICIENT';
    this.roll.length = 0;
    this.samples.length = 0;
    this.notifyUpdate();
  }

  private handleStationaryWaiting(fix: GnssFix, kmh: number, gapMs: number): void {
    if (gapMs > MAX_GAP_MS) {
      this.stationarySinceMs = 0;
      this.stationaryCount = 0;
    }

    if (kmh <= STANDSTILL_KMH) {
      if (this.stationarySinceMs === 0) {
        this.stationarySinceMs = fix.elapsedMs;
        this.stationaryCount = 1;
      } else {
        this.stationaryCount++;
      }

      if (
        this.state === 'WAITING_STANDSTILL' &&
        this.stationaryCount >= 2 &&
        fix.elapsedMs - this.stationarySinceMs >= STANDSTILL_HOLD_MS
      ) {
        this.state = 'WAITING_LAUNCH';
        this.notifyUpdate();
      }
      return;
    }

    if (
      this.state === 'WAITING_LAUNCH' &&
      kmh > LAUNCH_KMH &&
      this.stationarySinceMs > 0 &&
      gapMs <= MAX_GAP_MS
    ) {
      const reference = this.findLastBelow(fix, PerformanceCalculator.START_KMH);
      this.beginRun(fix, reference, PerformanceCalculator.START_KMH, false);
      return;
    }

    this.stationarySinceMs = 0;
    this.stationaryCount = 0;
    if (this.state === 'WAITING_LAUNCH') {
      this.state = 'WAITING_STANDSTILL';
    }
    this.notifyUpdate();
  }

  private handleRollingWaiting(fix: GnssFix, kmh: number, gapMs: number): void {
    if (kmh < this.modeSpec.startThresholdKmh) {
      this.notifyUpdate();
      return;
    }

    const reference = this.findLastBelow(fix, this.modeSpec.startThresholdKmh);
    if (!reference) {
      this.notifyUpdate();
      return;
    }
    if (gapMs > MAX_GAP_MS) {
      this.notifyUpdate();
      return;
    }
    this.beginRun(fix, reference, this.modeSpec.startThresholdKmh, true);
  }

  private findLastBelow(current: GnssFix, thresholdKmh: number): GnssFix | null {
    for (let i = this.roll.length - 1; i >= 0; i--) {
      const f = this.roll[i];
      if (f.elapsedMs >= current.elapsedMs) continue;
      if (gnssFixSpeedKmh(f) <= thresholdKmh + 1e-9) return f;
    }
    return null;
  }

  private beginRun(
    firstMoving: GnssFix,
    referenceBelow: GnssFix | null,
    thresholdKmh: number,
    rolling: boolean,
  ): void {
    if (!referenceBelow) {
      if (rolling) return;
      this.failWithoutRecord('起步前没有速度 ≤0.5 km/h 的静止基准，无法可靠确定起步时刻');
      return;
    }

    const gapMs = firstMoving.elapsedMs - referenceBelow.elapsedMs;
    if (gapMs <= 0 || gapMs > MAX_GAP_MS) {
      if (rolling) {
        this.notifyUpdate();
        return;
      }
      this.failWithoutRecord('静止样本与起步样本间隔过大，无法插值起步时刻');
      return;
    }

    const v0 = gnssFixSpeedKmh(referenceBelow);
    const v1 = gnssFixSpeedKmh(firstMoving);
    if (v1 - v0 < 0.2) {
      if (rolling) {
        this.notifyUpdate();
        return;
      }
      this.failWithoutRecord('起步样本速度增量不足，疑似定位噪声');
      return;
    }
    if (!rolling && v1 > 50.0) {
      this.failWithoutRecord('检测到起步时速度已超过 50 km/h，疑似未从静止起步');
      return;
    }

    const fraction = (thresholdKmh - v0) / (v1 - v0);
    const t0 = referenceBelow.elapsedMs + fraction * gapMs;
    if (t0 < referenceBelow.elapsedMs - 1 || t0 > firstMoving.elapsedMs + 1) {
      this.failWithoutRecord('起点阈值插值超出相邻样本范围');
      return;
    }

    if (!rolling && this.assistCandidateActive) {
      const delta = firstMoving.elapsedMs - this.assistCandidateMs;
      this.assistValidated = delta >= -200 && delta <= ACCEL_CONFIRM_MS;
      if (this.assistValidated) {
        this.assistLeadMs = Math.round(t0 - this.assistCandidateMs);
      }
      this.assistCandidateActive = false;
      this.assistDeadlineMs = 0;
    }

    // Keep t0 strictly in the GNSS clock domain.
    this.t0Ms = t0;
    this.startWallMs = this.interpolateWallFixes(referenceBelow, firstMoving, t0);
    this.tEndMs = 0;
    this.endWallMs = 0;
    this.finishCandidateTEndMs = 0;
    this.finishCandidateFixMs = 0;
    this.finishCandidateWallMs = 0;
    this.startConfirmed = false;
    this.maxRunSpeedKmh = v1;
    this.endSpeedKmhAtFinish = Number.NaN;
    this.invalidReason = '';
    this.quality = 'FAIR';

    this.samples.length = 0;
    for (const f of this.roll) {
      if (f.elapsedMs > firstMoving.elapsedMs) continue;
      const tMs = Math.round(f.elapsedMs - this.t0Ms);
      if (tMs >= -STORED_PRE_ROLL_MS) {
        this.addSample(f, tMs);
      }
    }
    if (this.samples.length === 0) {
      this.addSample(firstMoving, Math.round(firstMoving.elapsedMs - this.t0Ms));
    }

    if (isDistanceMode(this.modeSpec)) {
      const dtSec = (firstMoving.elapsedMs - this.t0Ms) / 1000.0;
      this.distanceAtLastSample = ((thresholdKmh / 3.6 + firstMoving.speedMps) / 2.0) * dtSec;
      this.distanceSampleTMs = Math.round(firstMoving.elapsedMs - this.t0Ms);
      this.distanceSampleSpeedMps = firstMoving.speedMps;
    }

    this.state = 'RUNNING';
    this.notifyUpdate();
  }

  private handleRunning(fix: GnssFix, kmh: number, gapMs: number): void {
    const tMs = Math.round(fix.elapsedMs - this.t0Ms);
    this.addSample(fix, tMs);

    if (gapMs > MAX_GAP_MS) {
      this.invalidate('GPS 中断');
      return;
    }

    if (!this.startConfirmed) {
      const confirmThreshold = isRollingMode(this.modeSpec)
        ? this.modeSpec.startThresholdKmh
        : PerformanceCalculator.START_KMH;
      if (kmh >= confirmThreshold) {
        this.startConfirmed = true;
      } else if (fix.elapsedMs - this.t0Ms > 2_000) {
        this.invalidate('速度回落，疑似跳变');
        return;
      }
    }

    if (kmh > this.maxRunSpeedKmh) this.maxRunSpeedKmh = kmh;

    if (
      hasSegmentsMode(this.modeSpec) &&
      kmh >= 5.0 &&
      this.maxRunSpeedKmh - kmh > 8.0 &&
      kmh < this.modeSpec.endKmh - 5.0
    ) {
      this.invalidate('中途减速，成绩无效');
      return;
    }

    if (fix.elapsedMs - this.t0Ms > this.modeSpec.timeoutMs) {
      this.invalidate('超时');
      return;
    }

    if (isDistanceMode(this.modeSpec)) {
      this.handleDistanceRunning(fix, kmh, tMs);
      return;
    }

    if (kmh >= this.modeSpec.endKmh) {
      let previous: TestSample | null = null;
      for (let i = this.samples.length - 2; i >= 0; i--) {
        const s = this.samples[i];
        if (testSampleSpeedKmh(s) < this.modeSpec.endKmh) {
          previous = s;
          break;
        }
      }
      if (!previous) {
        this.invalidate('缺样本，无法插值终点');
        return;
      }

      const vPrev = testSampleSpeedKmh(previous);
      if (kmh <= vPrev) {
        this.invalidate('终点速度未上升');
        return;
      }
      const gap = tMs - previous.tMs;
      if (gap <= 0 || gap > MAX_GAP_MS) {
        this.invalidate('终点样本间隔过大');
        return;
      }
      const crossingAccel = (kmh - vPrev) / 3.6 / (gap / 1000.0);
      if (crossingAccel > MAX_FINISH_CROSSING_ACCEL_MPS2) {
        this.invalidate('终点速度跳变异常');
        return;
      }

      const fraction = (this.modeSpec.endKmh - vPrev) / (kmh - vPrev);
      const tEndRelMs = previous.tMs + fraction * gap;
      this.finishCandidateTEndMs = this.t0Ms + tEndRelMs;
      this.finishCandidateWallMs = this.interpolateWallSampleFix(previous, fix);
      this.finishCandidateFixMs = fix.elapsedMs;
      this.endSpeedKmhAtFinish = this.modeSpec.endKmh;
      this.tEndMs = this.finishCandidateTEndMs;
      this.state = 'FINISH_PENDING';
      this.notifyUpdate();
    }
  }

  private handleDistanceRunning(fix: GnssFix, kmh: number, tMs: number): void {
    const dtSec = (tMs - this.distanceSampleTMs) / 1000.0;
    if (dtSec <= 0.0) return;
    const segment = ((this.distanceSampleSpeedMps + kmh / 3.6) / 2.0) * dtSec;
    const before = this.distanceAtLastSample;
    const after = before + segment;

    if (after >= this.modeSpec.distanceMeters) {
      let fraction = segment <= 0.0 ? 0.0 : (this.modeSpec.distanceMeters - before) / segment;
      fraction = Math.max(0.0, Math.min(1.0, fraction));
      const tEndRelMs = this.distanceSampleTMs + fraction * (tMs - this.distanceSampleTMs);
      this.finishCandidateTEndMs = this.t0Ms + tEndRelMs;
      this.finishCandidateWallMs = this.interpolateWallAtMs(tEndRelMs);
      this.finishCandidateFixMs = fix.elapsedMs;
      this.endSpeedKmhAtFinish =
        (this.distanceSampleSpeedMps + fraction * (kmh / 3.6 - this.distanceSampleSpeedMps)) * 3.6;
      this.tEndMs = this.finishCandidateTEndMs;
      this.state = 'FINISH_PENDING';
      this.notifyUpdate();
      return;
    }

    this.distanceAtLastSample = after;
    this.distanceSampleTMs = tMs;
    this.distanceSampleSpeedMps = kmh / 3.6;
  }

  private handleFinishPending(fix: GnssFix, kmh: number, gapMs: number): void {
    this.addSample(fix, Math.round(fix.elapsedMs - this.t0Ms));

    if (gapMs > MAX_GAP_MS) {
      this.invalidate('终点确认时 GPS 中断');
      return;
    }

    if (isDistanceMode(this.modeSpec)) {
      if (kmh < this.endSpeedKmhAtFinish - 10.0) {
        this.invalidate('终点后速度回落，疑似跳变');
        return;
      }
    } else if (kmh < this.modeSpec.endKmh - FINISH_CONFIRM_MAX_DROP_KMH) {
      this.invalidate('终点后速度回落，疑似跳变');
      return;
    }

    this.endWallMs = this.finishCandidateWallMs;
    this.finishValid();
  }

  private finishValid(): void {
    const durationRawMs = this.finishCandidateTEndMs - this.t0Ms;
    if (durationRawMs <= 0) {
      this.invalidate('终点时间异常');
      return;
    }
    this.state = 'FINISHED';
    this.tEndMs = this.finishCandidateTEndMs;
    this.endWallMs = this.finishCandidateWallMs;
    const durationMs = Math.round(durationRawMs);
    this.validFinish(durationMs);
  }

  private validFinish(durationMs: number): void {
    const maxGap = PerformanceCalculator.maxGapMs(this.samples, 0.0, durationMs);
    const rate = PerformanceCalculator.gpsRateHz(this.samples, 0.0, durationMs);
    this.quality = this.classifyQuality(rate, maxGap);
    this.invalidReason = '';

    const record = this.buildRecord(true, durationMs, durationMs, rate);
    this.listener?.onTestFinished?.(record);
    this.listener?.onSessionUpdated?.();
  }

  private failWithoutRecord(reason: string): void {
    this.state = 'INVALID';
    this.invalidReason = reason;
    this.quality = 'INSUFFICIENT';
    this.listener?.onTestFinished?.(null);
    this.listener?.onSessionUpdated?.();
  }

  private invalidate(reason: string): void {
    if (this.state === 'FINISHED' || this.state === 'INVALID') return;

    this.state = 'INVALID';
    this.invalidReason = reason;
    this.quality =
      reason.includes('信号') || reason.includes('中断')
        ? 'INTERRUPTED'
        : reason.includes('取消') || reason.includes('后台')
          ? 'ABORTED'
          : 'INSUFFICIENT';

    if (this.t0Ms <= 0) {
      this.listener?.onTestFinished?.(null);
      this.listener?.onSessionUpdated?.();
      return;
    }

    const endMsAbs =
      this.tEndMs > 0 ? this.tEndMs : this.lastFixMs > 0 ? this.lastFixMs : this.t0Ms;
    const durationMs = Math.max(0, Math.trunc(endMsAbs - this.t0Ms));
    const rate = PerformanceCalculator.gpsRateHz(this.samples, 0.0, durationMs);
    if (this.endWallMs <= 0) {
      this.endWallMs =
        this.lastFixMs > 0 ? this.startWallMs + durationMs : this.nowWallMs();
    }

    const record = this.buildRecord(false, durationMs, durationMs, rate);
    this.listener?.onTestFinished?.(record);
    this.listener?.onSessionUpdated?.();
  }

  private buildRecord(
    valid: boolean,
    durationMs: number,
    endMs: number,
    rate: number,
  ): TestRecord {
    const startedAtMs = this.startWallMs > 0 ? this.startWallMs : this.nowWallMs();
    const endedAtMs =
      this.endWallMs > 0 ? this.endWallMs : startedAtMs + Math.max(0, durationMs);

    const sortedSamples = [...this.samples].sort((a, b) => a.tMs - b.tMs);
    const segments = hasSegmentsMode(this.modeSpec)
      ? PerformanceCalculator.segments(
          sortedSamples,
          0.0,
          endMs,
          this.modeSpec.startThresholdKmh,
          this.modeSpec.endKmh,
        )
      : [];

    return {
      id: 0,
      startedAtMs,
      endedAtMs,
      createdAtMs: this.nowWallMs(),
      durationMs: valid ? durationMs : durationMs > 0 ? durationMs : -1,
      totalG:
        valid && hasSegmentsMode(this.modeSpec)
          ? PerformanceCalculator.totalG(
              this.modeSpec.startThresholdKmh,
              this.modeSpec.endKmh,
              durationMs,
            )
          : Number.NaN,
      startSpeedKmh: this.modeSpec.startThresholdKmh,
      endSpeedKmh: isDistanceMode(this.modeSpec)
        ? valid && Number.isFinite(this.endSpeedKmhAtFinish)
          ? this.endSpeedKmhAtFinish
          : this.lastSpeedKmh
        : valid
          ? this.modeSpec.endKmh
          : this.lastSpeedKmh,
      mode: this.modeSpec.id,
      forcedStart: this.forcedStart,
      assistEnabled: isStationaryMode(this.modeSpec) && this.assistEnabled,
      assistTriggered: this.assistTriggeredEver,
      assistValidated: this.assistValidated,
      assistLeadMs: this.assistLeadMs,
      assistRejected: this.assistRejected,
      valid,
      quality: this.quality,
      reason: this.invalidReason,
      gpsRateHz: rate,
      sampleCount: this.samples.length,
      samples: sortedSamples,
      segments,
    };
  }

  private classifyQuality(rate: number, maxGap: number): TestQuality {
    if (rate >= 5.0 && maxGap <= 1_000) return 'GOOD';
    if (rate >= 1.0 && maxGap <= 2_200) return 'FAIR';
    return 'POOR';
  }

  private addToRoll(fix: GnssFix): void {
    this.roll.push(fix);
    const cutoff = fix.elapsedMs - PRE_ROLL_MS;
    while (this.roll.length > 0 && this.roll[0].elapsedMs < cutoff) {
      this.roll.shift();
    }
  }

  private addSample(fix: GnssFix, tMs: number): void {
    if (this.samples.length > 0 && this.samples[this.samples.length - 1].tMs === tMs) {
      return;
    }
    this.samples.push({
      tMs,
      wallMs: fix.wallMillis,
      speedMps: fix.speedMps,
      accuracyM: fix.accuracyM,
      speedAccuracyMps: fix.speedAccuracyMps,
      latitude: fix.latitude,
      longitude: fix.longitude,
    });
  }

  private interpolateWallFixes(a: GnssFix, b: GnssFix, tMs: number): number {
    if (a.wallMillis <= 0) return b.wallMillis > 0 ? b.wallMillis : this.nowWallMs();
    if (b.wallMillis <= 0) return a.wallMillis;
    const dt = b.elapsedMs - a.elapsedMs;
    if (dt <= 0) return a.wallMillis;
    const f = Math.max(0.0, Math.min(1.0, (tMs - a.elapsedMs) / dt));
    return Math.round(a.wallMillis + f * (b.wallMillis - a.wallMillis));
  }

  private interpolateWallSampleFix(a: TestSample, b: GnssFix): number {
    if (a.wallMs <= 0) return b.wallMillis > 0 ? b.wallMillis : this.nowWallMs();
    if (b.wallMillis <= 0) return a.wallMs;
    const aMs = this.t0Ms + a.tMs;
    const dt = b.elapsedMs - aMs;
    if (dt <= 0) return b.wallMillis;
    const f = Math.max(0.0, Math.min(1.0, (this.finishCandidateTEndMs - aMs) / dt));
    return Math.round(a.wallMs + f * (b.wallMillis - a.wallMs));
  }

  private interpolateWallAtMs(tMs: number): number {
    let prev: TestSample | null = null;
    for (const s of this.samples) {
      if (s.wallMs <= 0) continue;
      if (s.tMs >= tMs) {
        if (!prev) return s.wallMs;
        const dt = s.tMs - prev.tMs;
        if (dt <= 0) return s.wallMs;
        const f = (tMs - prev.tMs) / dt;
        return Math.round(prev.wallMs + f * (s.wallMs - prev.wallMs));
      }
      prev = s;
    }
    return prev ? prev.wallMs : this.nowWallMs();
  }

  private notifyUpdate(): void {
    this.listener?.onSessionUpdated?.();
  }
}
