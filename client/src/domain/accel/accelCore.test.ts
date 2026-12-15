import { describe, expect, it } from 'vitest';
import { AccelAssistPolicy } from './accelAssistPolicy';
import { AccelHistoryFormatter } from './accelHistoryFormatter';
import { AccelMilestoneTracker } from './accelMilestoneTracker';
import { AccelSpeedFilter } from './accelSpeedFilter';
import type { GnssFix, TestRecord } from './models';
import { PerformanceCalculator } from './performanceCalculator';
import { ZeroHundredSession, shouldSilentRearm } from './zeroHundredSession';

function makeFix(elapsedMs: number, speedKmh: number, accuracyM = 3.0): GnssFix {
  return {
    elapsedMs,
    wallMillis: 1_700_000_000_000 + elapsedMs,
    speedMps: speedKmh / 3.6,
    accuracyM,
    speedAccuracyMps: 0.2,
    latitude: 31.23,
    longitude: 121.47,
  };
}

function armToLaunch(session: ZeroHundredSession): number {
  session.onGnssFix(makeFix(1_000, 0.0));
  session.onGnssFix(makeFix(2_000, 0.0));
  session.onGnssFix(makeFix(3_000, 0.0));
  expect(session.getState()).toBe('WAITING_LAUNCH');
  return 3_000;
}

describe('ZeroHundredSession & PerformanceCalculator', () => {
  it('completes a valid 0-100 run with linear interpolation, live 0-60 crossing, and 10 segments', () => {
    let finished: TestRecord | null = null;
    const session = new ZeroHundredSession({
      onTestFinished: (rec) => {
        finished = rec;
      },
    });

    const tBase = armToLaunch(session);
    // 1 Hz constant acceleration of 20 km/h per second -> crosses 0.5 at tBase+25ms, 60 at +3000ms, 100 at +5000ms
    session.onGnssFix(makeFix(tBase + 1_000, 20.0));
    expect(session.getState()).toBe('RUNNING');
    expect(Number.isNaN(session.getCrossing60Ms())).toBe(true);

    session.onGnssFix(makeFix(tBase + 2_000, 40.0));
    session.onGnssFix(makeFix(tBase + 3_000, 60.0));
    expect(session.getCrossing60Ms()).toBeCloseTo(2_975, 0);

    session.onGnssFix(makeFix(tBase + 4_000, 80.0));
    session.onGnssFix(makeFix(tBase + 5_000, 100.0));
    expect(session.getState()).toBe('FINISH_PENDING');

    // Next fix confirms finish
    session.onGnssFix(makeFix(tBase + 6_000, 104.0));
    expect(session.getState()).toBe('FINISHED');
    expect(finished).not.toBeNull();
    expect(finished!.valid).toBe(true);
    expect(finished!.durationMs).toBe(4_975);
    expect(finished!.segments).toHaveLength(10);
    expect(finished!.totalG).toBeCloseTo(
      PerformanceCalculator.totalG(0.5, 100.0, 4_975),
      5,
    );
  });

  it('keeps t0 strictly in the GNSS clock domain even when accelerometer assist triggers early', () => {
    const session = new ZeroHundredSession();
    session.setAssistEnabled(true);
    const tBase = armToLaunch(session);

    // Accelerometer triggers 200ms after standstill baseline
    session.onAccel(2.5, 0.1, tBase + 50);
    session.onAccel(2.5, 0.1, tBase + 250);
    expect(session.isAssistTriggeredEver()).toBe(true);

    // First moving GNSS fix at tBase + 1000ms with 20 km/h -> GNSS t0 = tBase + 25ms
    session.onGnssFix(makeFix(tBase + 1_000, 20.0));
    expect(session.getState()).toBe('RUNNING');
    expect(session.isAssistValidated()).toBe(true);
    expect(session.getT0Ms()).toBeCloseTo(tBase + 25, 1);
  });

  it('applies 12 km/h finish deceleration tolerance (88.5 confirms, 87.5 invalidates)', () => {
    const runToPending = () => {
      let rec: TestRecord | null = null;
      const s = new ZeroHundredSession({ onTestFinished: (r) => (rec = r) });
      const t = armToLaunch(s);
      s.onGnssFix(makeFix(t + 1_000, 20.0));
      s.onGnssFix(makeFix(t + 2_000, 40.0));
      s.onGnssFix(makeFix(t + 3_000, 60.0));
      s.onGnssFix(makeFix(t + 4_000, 80.0));
      s.onGnssFix(makeFix(t + 5_000, 102.0));
      expect(s.getState()).toBe('FINISH_PENDING');
      return { s, t, getRec: () => rec };
    };

    // Driver lifts off on hearing "100": drops to 88.5 km/h (within 12 km/h tolerance) -> VALID
    const ok = runToPending();
    ok.s.onGnssFix(makeFix(ok.t + 6_000, 88.5));
    expect(ok.s.getState()).toBe('FINISHED');
    expect(ok.getRec()?.valid).toBe(true);

    // Drops to 87.5 km/h (> 12 km/h drop) -> INVALID spike
    const bad = runToPending();
    bad.s.onGnssFix(makeFix(bad.t + 6_000, 87.5));
    expect(bad.s.getState()).toBe('INVALID');
    expect(bad.getRec()?.valid).toBe(false);
  });

  it('rejects impossible finish crossing acceleration (> 25 m/s^2)', () => {
    const session = new ZeroHundredSession();
    const t = armToLaunch(session);
    session.onGnssFix(makeFix(t + 1_000, 20.0));
    // Jump from 20 to 130 km/h in 1s (~30.5 m/s^2 > 25 m/s^2)
    session.onGnssFix(makeFix(t + 2_000, 130.0));
    expect(session.getState()).toBe('INVALID');
    expect(session.getInvalidReason()).toContain('跳变');
  });

  it('shouldSilentRearm matches < 40 km/h casual driving rule', () => {
    const dummyInvalid = { valid: false } as TestRecord;
    const dummyValid = { valid: true } as TestRecord;
    expect(shouldSilentRearm({ wasManualCancel: false, record: dummyInvalid, peakKmh: 35 })).toBe(true);
    expect(shouldSilentRearm({ wasManualCancel: false, record: dummyInvalid, peakKmh: 45 })).toBe(false);
    expect(shouldSilentRearm({ wasManualCancel: true, record: dummyInvalid, peakKmh: 85 })).toBe(true);
    expect(shouldSilentRearm({ wasManualCancel: false, record: null, peakKmh: 85 })).toBe(true);
    expect(shouldSilentRearm({ wasManualCancel: false, record: dummyValid, peakKmh: 100 })).toBe(false);
  });

  it('supports rolling 60-160 and distance 0-400m modes', () => {
    let rollRec: TestRecord | null = null;
    const roll = new ZeroHundredSession({ onTestFinished: (r) => (rollRec = r) }, 'SIXTY_160');
    roll.onGnssFix(makeFix(1_000, 50));
    roll.onGnssFix(makeFix(2_000, 70));
    expect(roll.getState()).toBe('RUNNING');
    roll.onGnssFix(makeFix(3_000, 100));
    roll.onGnssFix(makeFix(4_000, 130));
    roll.onGnssFix(makeFix(5_000, 165));
    expect(roll.getState()).toBe('FINISH_PENDING');
    roll.onGnssFix(makeFix(6_000, 165));
    expect(roll.getState()).toBe('FINISHED');
    expect(rollRec!.valid).toBe(true);

    let distRec: TestRecord | null = null;
    const dist = new ZeroHundredSession({ onTestFinished: (r) => (distRec = r) }, 'ZERO_400M');
    const t = armToLaunch(dist);
    for (let i = 1; i <= 18; i++) {
      dist.onGnssFix(makeFix(t + i * 1_000, Math.min(180, i * 15)));
      if (dist.getState() === 'FINISHED') break;
    }
    expect(dist.getState()).toBe('FINISHED');
    expect(distRec!.valid).toBe(true);
  });
});

describe('AccelMilestoneTracker, AccelSpeedFilter, AccelHistoryFormatter & AccelAssistPolicy', () => {
  it('fires 60 and 100 cues strictly once per run from raw speed, skipping 60 on jump', () => {
    const tracker = new AccelMilestoneTracker();
    expect(tracker.evaluate('WAITING_LAUNCH', 0)).toBeNull();
    expect(tracker.evaluate('RUNNING', 59.9)).toBeNull();
    expect(tracker.evaluate('RUNNING', 60.0)).toBe('SPEED_60');
    expect(tracker.evaluate('RUNNING', 75.0)).toBeNull();
    expect(tracker.evaluate('FINISH_PENDING', 101.0)).toBe('SPEED_100');
    expect(tracker.evaluate('FINISHED', 102.0)).toBeNull();

    // Reset on waiting state, then jump straight across both 60 and 100
    expect(tracker.evaluate('WAITING_STANDSTILL', 0)).toBeNull();
    expect(tracker.evaluate('RUNNING', 103.0)).toBe('SPEED_100');
  });

  it('AccelSpeedFilter smoothly predicts between 1 Hz fixes and applies deadband', () => {
    const filter = new AccelSpeedFilter();
    filter.onFix(0.0, 1_000);
    filter.onFix(10.0, 2_000);
    filter.tick(2_000);
    // Smooth correction ramps up without instantaneous snap, then predicts ahead of 36 km/h
    const early = filter.tick(2_200);
    expect(early).toBeGreaterThan(20.0);
    expect(early).toBeLessThan(36.0);
    filter.tick(2_400);
    const mid = filter.tick(2_600);
    expect(mid).toBeGreaterThan(36.0);
    expect(filter.gpsRateHz()).toBeCloseTo(1.0, 2);

    filter.reset();
    filter.onFix(0.2, 5_000);
    expect(filter.tick(5_000)).toBe(0);
  });

  it('AccelHistoryFormatter formats precision, selects best run, and builds 0-60 detail', () => {
    expect(AccelHistoryFormatter.formatDuration(4_567, 1.0)).toBe('4.6');
    expect(AccelHistoryFormatter.formatDuration(4_567, 5.0)).toBe('4.57');
    expect(AccelHistoryFormatter.shortInvalidBadge('终点后速度回落，疑似跳变')).toBe('数据异常');
    expect(AccelHistoryFormatter.shortInvalidBadge('中途减速，成绩无效')).toBe('中途减速');

    let r1: TestRecord | null = null;
    const s = new ZeroHundredSession({ onTestFinished: (r) => (r1 = r) });
    const t = armToLaunch(s);
    s.onGnssFix(makeFix(t + 1_000, 20));
    s.onGnssFix(makeFix(t + 2_000, 40));
    s.onGnssFix(makeFix(t + 3_000, 60));
    s.onGnssFix(makeFix(t + 4_000, 80));
    s.onGnssFix(makeFix(t + 5_000, 100));
    s.onGnssFix(makeFix(t + 6_000, 100));
    const rec1: TestRecord = { ...r1!, id: 1 };
    const rec2: TestRecord = { ...r1!, id: 2, durationMs: 4_200 };

    const items = AccelHistoryFormatter.buildHistoryItems([rec1, rec2]);
    expect(items.find((i) => i.id === 2)?.isBest).toBe(true);
    expect(items.find((i) => i.id === 1)?.isBest).toBe(false);

    const detail = AccelHistoryFormatter.buildDetail(rec1);
    expect(detail.zeroTo60Text).toBe('3.0 s');
    expect(detail.segments).toHaveLength(10);
    expect(detail.segments[0].rangeLabel).toBe('0–10');

    expect(
      AccelAssistPolicy.shouldRegister({
        assistEnabled: true,
        foreground: true,
        sessionActive: true,
        sessionFinished: false,
        sensorAvailable: true,
      }),
    ).toBe(true);
    expect(AccelAssistPolicy.canToggle(true)).toBe(false);
    expect(AccelAssistPolicy.canToggle(false)).toBe(true);
  });
});
