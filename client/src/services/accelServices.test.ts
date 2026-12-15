import { describe, expect, it } from 'vitest';
import {
  ACCEL_DEBUG_SCENARIOS,
  accelDebugStepsFor,
} from '../demo/accelDemoTimelines';
import type { TestRecord } from '../domain/accel/models';
import { ZeroHundredSession, shouldSilentRearm } from '../domain/accel/zeroHundredSession';
import { AccelHistoryStore } from './accelStore';
import {
  ACCEL_VOICE_OPTIONS,
  DEFAULT_ACCEL_VOICE,
  normalizeAccelVoice,
  resolveAccelAudioUrls,
} from './accelVoice';
import { maskSecret } from './settingsStore';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
}

describe('AccelVoice assets & settings masking', () => {
  it('defaults to 冰糖 (bingtang) and maps all 5 preset voices to offline WAV URLs', () => {
    expect(DEFAULT_ACCEL_VOICE).toBe('冰糖');
    expect(ACCEL_VOICE_OPTIONS).toHaveLength(5);
    expect(normalizeAccelVoice(null)).toBe('冰糖');
    expect(normalizeAccelVoice('unknown')).toBe('冰糖');
    expect(resolveAccelAudioUrls('冰糖')).toEqual({
      url60: '/audio/accel_bingtang_60.wav',
      url100: '/audio/accel_bingtang_100.wav',
    });
    expect(resolveAccelAudioUrls('mimo_default')).toEqual({
      url60: '/audio/accel_default_60.wav',
      url100: '/audio/accel_default_100.wav',
    });
    expect(resolveAccelAudioUrls('白桦')).toEqual({
      url60: '/audio/accel_baihua_60.wav',
      url100: '/audio/accel_baihua_100.wav',
    });
  });

  it('masks server AK without exposing full secret', () => {
    expect(maskSecret('')).toBe('');
    expect(maskSecret('abc')).toBe('••••••');
    expect(maskSecret('ABCDEFGHIJKL')).toBe('ABC••••JKL');
  });
});

describe('AccelHistoryStore & AccelDebugTimelines end-to-end', () => {
  it('persists, picks best, deletes single record, and clears all', () => {
    const store = new AccelHistoryStore(new MemoryStorage());
    expect(store.loadAll()).toEqual([]);

    const baseRec = {
      id: 0,
      startedAtMs: 1_700_000_000_000,
      endedAtMs: 1_700_000_005_000,
      createdAtMs: 1_700_000_005_000,
      durationMs: 5_200,
      totalG: 0.54,
      startSpeedKmh: 0.5,
      endSpeedKmh: 100,
      mode: 'ZERO_100' as const,
      forcedStart: false,
      assistEnabled: false,
      assistTriggered: false,
      assistValidated: false,
      assistLeadMs: 0,
      assistRejected: 0,
      valid: true,
      quality: 'FAIR' as const,
      reason: '',
      gpsRateHz: 1,
      sampleCount: 8,
      samples: [],
      segments: [],
    };

    const r1 = store.save(baseRec);
    const r2 = store.save({ ...baseRec, durationMs: 4_600, startedAtMs: 1_700_000_010_000 });
    expect(r1.id).toBe(1);
    expect(r2.id).toBe(2);
    expect(store.bestValid('ZERO_100')?.id).toBe(2);

    store.delete(2);
    expect(store.loadAll()).toHaveLength(1);
    expect(store.bestValid('ZERO_100')?.id).toBe(1);

    store.deleteAll();
    expect(store.loadAll()).toEqual([]);
  });

  it('runs STANDARD_RUN, CASUAL_CREEP, and FINISH_SPIKE timelines through real ZeroHundredSession', () => {
    expect(ACCEL_DEBUG_SCENARIOS).toHaveLength(5);

    const runTimeline = (
      scenario: 'STANDARD_RUN' | 'CASUAL_CREEP' | 'FINISH_SPIKE',
    ): { session: ZeroHundredSession; rec: TestRecord | null } => {
      let rec: TestRecord | null = null;
      const session = new ZeroHundredSession({ onTestFinished: (r) => (rec = r) });
      session.setAssistEnabled(true);
      let t = 1_000;
      for (const step of accelDebugStepsFor(scenario)) {
        t += step.delayMs;
        if (step.accelMps2 !== undefined) {
          session.onAccel(step.accelMps2, 0.05, t);
        } else if (step.speedKmh !== undefined) {
          session.onGnssFix({
            elapsedMs: t,
            wallMillis: 1_700_000_000_000 + t,
            speedMps: step.speedKmh / 3.6,
            accuracyM: 3.0,
            speedAccuracyMps: 0.2,
            latitude: 32.0603,
            longitude: 118.7969,
          });
        }
      }
      return { session, rec };
    };

    const std = runTimeline('STANDARD_RUN');
    expect(std.session.getState()).toBe('FINISHED');
    expect(std.rec?.valid).toBe(true);
    expect(std.rec?.assistValidated).toBe(true);

    const creep = runTimeline('CASUAL_CREEP');
    expect(creep.session.getState()).toBe('INVALID');
    expect(
      shouldSilentRearm({
        wasManualCancel: false,
        record: creep.rec,
        peakKmh: creep.session.getMaxRunSpeedKmh(),
      }),
    ).toBe(true);

    const spike = runTimeline('FINISH_SPIKE');
    expect(spike.session.getState()).toBe('INVALID');
    expect(
      shouldSilentRearm({
        wasManualCancel: false,
        record: spike.rec,
        peakKmh: spike.session.getMaxRunSpeedKmh(),
      }),
    ).toBe(false);
  });
});
