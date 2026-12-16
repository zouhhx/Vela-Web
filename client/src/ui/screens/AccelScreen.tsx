import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ACCEL_DEBUG_SCENARIOS,
  type AccelDebugScenarioId,
  accelDebugStepsFor,
} from '../../demo/accelDemoTimelines';
import { AccelAssistPolicy } from '../../domain/accel/accelAssistPolicy';
import { type AccelPreviousFix, resolveAccelGnssFix } from '../../domain/accel/accelGnssAdapter';
import {
  AccelHistoryFormatter,
  type AccelHistoryItem,
} from '../../domain/accel/accelHistoryFormatter';
import { AccelMilestoneTracker } from '../../domain/accel/accelMilestoneTracker';
import { AccelSpeedFilter } from '../../domain/accel/accelSpeedFilter';
import type { GnssFix, TestRecord } from '../../domain/accel/models';
import { PerformanceCalculator } from '../../domain/accel/performanceCalculator';
import {
  type SessionState,
  ZeroHundredSession,
  shouldSilentRearm,
} from '../../domain/accel/zeroHundredSession';
import type { GpsSample } from '../../domain/models';
import { AccelSensorService } from '../../services/accelSensor';
import { AccelHistoryStore } from '../../services/accelStore';
import {
  ACCEL_VOICE_OPTIONS,
  AccelVoicePlayer,
  normalizeAccelVoice,
} from '../../services/accelVoice';
import type { GeolocationPermissionState } from '../../services/geolocation';
import { AccelGauge, type AccelStatusKind } from '../components/AccelGauge';
import { SlmDialog, SlmSwitch, SlmTopBar } from '../components/SlmControls';
import type { SlmColors } from '../theme/tokens';

export interface AccelScreenProps {
  gpsSample: GpsSample;
  locationPermission: GeolocationPermissionState;
  voiceEnabled: boolean;
  voiceId: string;
  assistEnabled: boolean;
  devUnlocked: boolean;
  voicePlayer?: AccelVoicePlayer;
  colors: SlmColors;
  onToggleVoice: (enabled: boolean) => void;
  onBack: () => void;
}

type AccelAction = 'NONE' | 'CANCEL' | 'RETRY';

function formatTimer(ms: number): string {
  if (ms <= 0 || !Number.isFinite(ms)) return '0.00';
  return (ms / 1000.0).toFixed(2);
}

function formatRecordTimestamp(epochMs: number): string {
  if (!epochMs || epochMs <= 0) return '';
  const d = new Date(epochMs);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}月${day}日 ${hh}:${mm}`;
}

/**
 * 1:1 port of Android AccelScreen.kt + AccelViewModel.kt + AccelDebugControls.kt.
 * Auto-arms on enter; pure GNSS t0; 12 km/h finish tolerance; <40 km/h silent re-arm;
 * offline MiMo WAV voice callouts (default 冰糖); expandable history with confirm dialogs.
 */
export function AccelScreen({
  gpsSample,
  locationPermission,
  voiceEnabled,
  voiceId,
  assistEnabled,
  devUnlocked,
  voicePlayer,
  colors,
  onToggleVoice,
  onBack,
}: AccelScreenProps) {
  const storeRef = useRef<AccelHistoryStore | null>(null);
  if (!storeRef.current) storeRef.current = new AccelHistoryStore();

  const ownsVoicePlayerRef = useRef(!voicePlayer);
  const voicePlayerRef = useRef<AccelVoicePlayer | null>(voicePlayer ?? null);
  if (!voicePlayerRef.current) voicePlayerRef.current = new AccelVoicePlayer();

  const sensorRef = useRef<AccelSensorService | null>(null);
  if (!sensorRef.current) sensorRef.current = new AccelSensorService();

  const filterRef = useRef(new AccelSpeedFilter());
  const milestoneRef = useRef(new AccelMilestoneTracker());
  const sessionRef = useRef<ZeroHundredSession | null>(null);
  const lastFixMsRef = useRef(0);
  const prevFixRef = useRef<AccelPreviousFix | null>(null);
  const lastRecordRef = useRef<TestRecord | null>(null);
  const newBestRef = useRef(false);
  const manualCancelRef = useRef(false);
  const simActiveRef = useRef(false);
  const simPersistRef = useRef(false);
  const simTimersRef = useRef<number[]>([]);

  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;
  const assistEnabledRef = useRef(assistEnabled);
  assistEnabledRef.current = assistEnabled;

  const [records, setRecords] = useState<TestRecord[]>(() => storeRef.current!.loadAll());
  const [viewMode, setViewMode] = useState<'measure' | 'history'>('measure');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const [debugOpen, setDebugOpen] = useState(false);
  const [runningScenario, setRunningScenario] = useState<AccelDebugScenarioId | null>(null);
  const [persistSim, setPersistSim] = useState(false);
  const [auditionVoice, setAuditionVoice] = useState(() => normalizeAccelVoice(voiceId));

  const [, setTickCounter] = useState(0);
  const forceRender = useCallback(() => setTickCounter((n) => (n + 1) % 1_000_000), []);

  const syncSensor = useCallback(() => {
    const sensor = sensorRef.current!;
    const current = sessionRef.current;
    const should = AccelAssistPolicy.shouldRegister({
      assistEnabled: assistEnabledRef.current && !simActiveRef.current,
      foreground: document.visibilityState === 'visible',
      sessionActive: current !== null,
      sessionFinished: current?.isFinishedLike() ?? false,
      sensorAvailable: sensor.isSupported(),
    });
    if (should) {
      sensor.start((lin, gyro, eventMs) => {
        sessionRef.current?.onAccel(lin, gyro, eventMs);
      });
    } else {
      sensor.stop();
    }
    current?.setAssistEnabled(assistEnabledRef.current);
  }, []);

  const maybeSpeak = useCallback((state: SessionState, rawSpeedKmh: number) => {
    const cue = milestoneRef.current.evaluate(state, rawSpeedKmh);
    if (cue && voiceEnabledRef.current) {
      void voicePlayerRef.current?.play(cue);
    }
  }, []);

  const armSession = useCallback(() => {
    lastRecordRef.current = null;
    newBestRef.current = false;
    manualCancelRef.current = false;
    milestoneRef.current.reset();
    voicePlayerRef.current?.stop();

    const next = new ZeroHundredSession(
      {
        onSessionUpdated: () => forceRender(),
        onTestFinished: (rec) => {
          const peakKmh = sessionRef.current?.getMaxRunSpeedKmh() ?? 0;
          const wasManualCancel = manualCancelRef.current;
          manualCancelRef.current = false;

          if (rec && rec.valid) {
            const bestBefore = storeRef.current!.bestValid('ZERO_100');
            newBestRef.current =
              !bestBefore || bestBefore.durationMs <= 0 || rec.durationMs < bestBefore.durationMs;
            lastRecordRef.current = rec;
            maybeSpeak('FINISHED', 100.0);
            sensorRef.current?.stop();
            if (!simActiveRef.current || simPersistRef.current) {
              const saved = storeRef.current!.save(rec);
              lastRecordRef.current = saved;
              setRecords(storeRef.current!.loadAll());
            }
            forceRender();
            return;
          }

          if (shouldSilentRearm({ wasManualCancel, record: rec, peakKmh })) {
            armSession();
            return;
          }

          lastRecordRef.current = rec;
          newBestRef.current = false;
          sensorRef.current?.stop();
          forceRender();
        },
      },
      'ZERO_100',
    );
    next.setAssistEnabled(assistEnabledRef.current);
    sessionRef.current = next;
    syncSensor();
    forceRender();
  }, [forceRender, maybeSpeak, syncSensor]);

  // Mount lifecycle: prepare offline WAVs, auto-arm session, handle visibilitychange
  useEffect(() => {
    const player = voicePlayerRef.current!;
    player.attachAutoUnlock();
    player.prepare(voiceId);
    armSession();

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        sensorRef.current?.stop();
        player.stop();
        if (sessionRef.current?.isRunningLike()) {
          sessionRef.current.stopAndInvalidate();
        }
      } else {
        syncSensor();
      }
      forceRender();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      for (const t of simTimersRef.current) window.clearTimeout(t);
      simTimersRef.current = [];
      sensorRef.current?.stop();
      if (ownsVoicePlayerRef.current) {
        player.dispose();
      } else {
        player.stop();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    voicePlayerRef.current?.prepare(voiceId);
    setAuditionVoice(normalizeAccelVoice(voiceId));
  }, [voiceId]);

  useEffect(() => {
    if (!voiceEnabled) voicePlayerRef.current?.stop();
  }, [voiceEnabled]);

  useEffect(() => {
    syncSensor();
  }, [assistEnabled, syncSensor]);

  // Feed live GPS samples into ZeroHundredSession (skipped while simulation mode is active)
  useEffect(() => {
    if (simActiveRef.current) return;
    const current = sessionRef.current;
    if (!current) return;
    const elapsedMs = gpsSample.elapsedMs ?? 0;
    if (lastFixMsRef.current > 0 && elapsedMs <= lastFixMsRef.current) return;

    const fix = resolveAccelGnssFix({
      sample: gpsSample,
      sessionState: current.getState(),
      nowElapsedMs: performance.now(),
      nowWallMs: Date.now(),
      previousFix: prevFixRef.current,
    });
    if (!fix) return;

    lastFixMsRef.current = fix.elapsedMs;
    prevFixRef.current = {
      elapsedMs: fix.elapsedMs,
      latitude: fix.latitude,
      longitude: fix.longitude,
    };
    filterRef.current.onFix(fix.speedMps, fix.elapsedMs);
    current.onGnssFix(fix);
    maybeSpeak(current.getState(), fix.speedMps * 3.6);
    forceRender();
  }, [gpsSample, forceRender, maybeSpeak]);

  // 50ms / 200ms UI & timeout ticker matching Android AccelViewModel
  useEffect(() => {
    let timerId = 0;
    const step = () => {
      const now = performance.now();
      sessionRef.current?.tick(now);
      forceRender();
      const active =
        (sessionRef.current?.isRunningLike() ?? false) || filterRef.current.displayKmh() > 0.5;
      timerId = window.setTimeout(step, active ? 50 : 200);
    };
    timerId = window.setTimeout(step, 200);
    return () => window.clearTimeout(timerId);
  }, [forceRender]);

  // Debug simulation runner
  const stopSimulation = useCallback(() => {
    for (const t of simTimersRef.current) window.clearTimeout(t);
    simTimersRef.current = [];
    setRunningScenario(null);
  }, []);

  useEffect(() => {
    if (!debugOpen && simActiveRef.current) {
      stopSimulation();
      simActiveRef.current = false;
      simPersistRef.current = false;
      filterRef.current.reset();
      lastFixMsRef.current = 0;
      voicePlayerRef.current?.prepare(voiceId);
      armSession();
    }
  }, [debugOpen, stopSimulation, armSession, voiceId]);

  const runScenario = (scenario: AccelDebugScenarioId) => {
    voicePlayerRef.current?.unlock();
    stopSimulation();
    simActiveRef.current = true;
    simPersistRef.current = persistSim;
    filterRef.current.reset();
    lastFixMsRef.current = 0;
    armSession();

    if (scenario === 'WAITING_GPS') {
      setRunningScenario(null);
      forceRender();
      return;
    }

    setRunningScenario(scenario);
    const steps = accelDebugStepsFor(scenario);
    let simElapsedMs = performance.now();

    const executeStep = (idx: number) => {
      if (idx >= steps.length) {
        setRunningScenario(null);
        return;
      }
      const step = steps[idx];
      const runNow = () => {
        const now = performance.now();
        simElapsedMs = Math.max(now, simElapsedMs + step.delayMs);
        if (step.clearFix) {
          filterRef.current.reset();
          lastFixMsRef.current = 0;
          armSession();
        } else if (step.accelMps2 !== undefined) {
          sessionRef.current?.onAccel(step.accelMps2, 0.05, simElapsedMs);
        } else if (step.speedKmh !== undefined) {
          const clampedMs =
            lastFixMsRef.current > 0 && simElapsedMs <= lastFixMsRef.current
              ? lastFixMsRef.current + 1
              : simElapsedMs;
          simElapsedMs = clampedMs;
          const fix: GnssFix = {
            elapsedMs: clampedMs,
            wallMillis: Date.now(),
            speedMps: step.speedKmh / 3.6,
            accuracyM: 3.0,
            speedAccuracyMps: 0.2,
            latitude: 32.0603,
            longitude: 118.7969,
          };
          lastFixMsRef.current = clampedMs;
          filterRef.current.onFix(fix.speedMps, fix.elapsedMs);
          const current = sessionRef.current;
          if (current) {
            current.onGnssFix(fix);
            maybeSpeak(current.getState(), step.speedKmh);
          }
          forceRender();
        }
        executeStep(idx + 1);
      };

      if (step.delayMs <= 0) {
        runNow();
      } else {
        const id = window.setTimeout(runNow, step.delayMs);
        simTimersRef.current.push(id);
      }
    };

    executeStep(0);
  };

  // Derive live UI state matching Android AccelViewModel.updateState()
  const now = performance.now();
  const current = sessionRef.current;
  const hasFix = lastFixMsRef.current > 0 && now - lastFixMsRef.current <= 3_000;
  const displayKmh = hasFix ? filterRef.current.tick(now) : 0;
  const lastRec = lastRecordRef.current;

  let statusKind: AccelStatusKind;
  if (!current) {
    statusKind = hasFix ? 'WAITING_STANDSTILL' : 'WAITING_GPS';
  } else if (current.isFinishedLike()) {
    statusKind = lastRec?.valid ? 'FINISHED_VALID' : 'FINISHED_INVALID';
  } else if (current.isRunningLike()) {
    statusKind = 'RUNNING';
  } else if (!hasFix) {
    statusKind = 'WAITING_GPS';
  } else if (current.getState() === 'WAITING_LAUNCH') {
    statusKind = 'READY_LAUNCH';
  } else {
    statusKind = 'WAITING_STANDSTILL';
  }

  let timerText = '0.00';
  if (statusKind === 'FINISHED_VALID' && lastRec) {
    timerText = AccelHistoryFormatter.formatDuration(lastRec.durationMs, lastRec.gpsRateHz);
  } else if (current && (current.isRunningLike() || statusKind === 'FINISHED_INVALID')) {
    timerText = formatTimer(current.getElapsedMs(now));
  }

  let progress = 0;
  if (statusKind === 'FINISHED_VALID') progress = 1;
  else if (statusKind === 'FINISHED_INVALID') progress = 0;
  else if (hasFix) progress = Math.max(0, Math.min(1, displayKmh / 100));

  const action: AccelAction =
    statusKind === 'RUNNING'
      ? 'CANCEL'
      : statusKind === 'FINISHED_VALID' || statusKind === 'FINISHED_INVALID'
        ? 'RETRY'
        : 'NONE';

  let zeroTo60Text = '—';
  if (statusKind === 'FINISHED_VALID' && lastRec) {
    const c60 = PerformanceCalculator.crossing(lastRec.samples, 60.0)?.tMs ?? null;
    if (c60 !== null) {
      zeroTo60Text = AccelHistoryFormatter.formatDurationWithUnit(
        Math.round(c60),
        lastRec.gpsRateHz,
      );
    }
  } else if (statusKind === 'RUNNING' && current) {
    const c60 = current.getCrossing60Ms();
    if (Number.isFinite(c60) && c60 > 0) {
      zeroTo60Text = AccelHistoryFormatter.formatDurationWithUnit(
        Math.round(c60),
        current.getGpsRateHz(),
      );
    }
  }

  const zeroTo100Text =
    statusKind === 'FINISHED_VALID' && lastRec
      ? AccelHistoryFormatter.formatDurationWithUnit(lastRec.durationMs, lastRec.gpsRateHz)
      : '—';

  const historyItems = useMemo(
    () => AccelHistoryFormatter.buildHistoryItems(records, 'ZERO_100'),
    [records],
  );
  const bestRecord = useMemo(() => {
    const valid = records.filter((r) => r.valid && r.durationMs > 0);
    if (valid.length === 0) return null;
    return [...valid].sort((a, b) => a.durationMs - b.durationMs)[0];
  }, [records]);

  const bestText = bestRecord
    ? AccelHistoryFormatter.formatDurationWithUnit(bestRecord.durationMs, bestRecord.gpsRateHz)
    : '—';

  const invalidBadge =
    statusKind === 'FINISHED_INVALID'
      ? AccelHistoryFormatter.shortInvalidBadge(lastRec?.reason || current?.getInvalidReason())
      : null;

  const canOpenHistory = statusKind !== 'RUNNING';
  const locationGranted = locationPermission !== 'denied' || debugOpen;

  const handlePrimaryAction = () => {
    voicePlayerRef.current?.unlock();
    const cur = sessionRef.current;
    if (!cur) {
      armSession();
    } else if (cur.isRunningLike()) {
      manualCancelRef.current = true;
      voicePlayerRef.current?.stop();
      cur.cancel();
    } else if (cur.isFinishedLike()) {
      armSession();
    }
  };

  const handleDeleteRecord = (id: number) => {
    storeRef.current!.delete(id);
    if (expandedId === id) setExpandedId(null);
    if (lastRecordRef.current?.id === id) {
      lastRecordRef.current = null;
      newBestRef.current = false;
    }
    setRecords(storeRef.current!.loadAll());
  };

  const handleClearAll = () => {
    storeRef.current!.deleteAll();
    setExpandedId(null);
    lastRecordRef.current = null;
    newBestRef.current = false;
    setRecords([]);
  };

  if (viewMode === 'history') {
    const validCount = historyItems.filter((i) => i.valid).length;
    const bestDateText = bestRecord ? formatRecordTimestamp(bestRecord.startedAtMs) : '';

    return (
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          backgroundColor: colors.bg,
          display: 'flex',
          flexDirection: 'column',
          paddingTop: 'env(safe-area-inset-top, 0px)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        <SlmTopBar
          title="记录"
          onBack={() => setViewMode('measure')}
          colors={colors}
          trailing={
            historyItems.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowClearConfirm(true)}
                className="slm-pressable"
                style={{
                  minHeight: '44px',
                  border: 'none',
                  background: 'transparent',
                  padding: '0 10px',
                  fontSize: '14px',
                  fontWeight: 500,
                  color: colors.red,
                }}
              >
                清空
              </button>
            ) : null
          }
        />

        {historyItems.length === 0 ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: colors.muted,
              fontSize: '15px',
            }}
          >
            暂无记录
          </div>
        ) : (
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '6px 16px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              maxWidth: '560px',
              width: '100%',
              margin: '0 auto',
            }}
          >
            {/* Summary Card */}
            <div
              style={{
                borderRadius: '20px',
                backgroundColor: colors.surface,
                border: `0.5px solid ${colors.hairline}`,
                padding: '14px',
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: '11px', color: colors.muted }}>最佳</div>
                <div
                  className="slm-tabular"
                  style={{
                    marginTop: '4px',
                    fontSize: '24px',
                    lineHeight: '28px',
                    fontWeight: 600,
                    color: bestText !== '—' ? colors.accent : colors.text,
                  }}
                >
                  {bestText}
                </div>
                {bestDateText && (
                  <div className="slm-tabular" style={{ marginTop: '2px', fontSize: '11px', color: colors.dim }}>
                    {bestDateText}
                  </div>
                )}
              </div>
              <div style={{ width: '0.5px', height: '32px', backgroundColor: colors.hairline }} />
              <div style={{ flex: 0.8, paddingLeft: '14px' }}>
                <div style={{ fontSize: '11px', color: colors.muted }}>有效 / 总计</div>
                <div
                  className="slm-tabular"
                  style={{
                    marginTop: '4px',
                    fontSize: '20px',
                    lineHeight: '26px',
                    fontWeight: 600,
                    color: colors.text,
                  }}
                >
                  {`${validCount} / ${historyItems.length}`}
                </div>
              </div>
            </div>

            {historyItems.map((item) => {
              const rawRec = records.find((r) => r.id === item.id) ?? null;
              const expanded = expandedId === item.id;
              const detail = expanded && rawRec ? AccelHistoryFormatter.buildDetail(rawRec) : null;
              return (
                <HistoryCard
                  key={item.id}
                  item={item}
                  expanded={expanded}
                  detail={detail}
                  colors={colors}
                  onToggle={() => setExpandedId(expanded ? null : item.id)}
                  onRequestDelete={() => setPendingDeleteId(item.id)}
                />
              );
            })}
          </div>
        )}

        {pendingDeleteId !== null && (
          <SlmDialog
            title="删除这条记录？"
            onDismiss={() => setPendingDeleteId(null)}
            confirmLabel="删除"
            confirmDestructive
            colors={colors}
            onConfirm={() => {
              const id = pendingDeleteId;
              setPendingDeleteId(null);
              handleDeleteRecord(id);
            }}
          />
        )}

        {showClearConfirm && (
          <SlmDialog
            title="清空全部记录？"
            onDismiss={() => setShowClearConfirm(false)}
            confirmLabel="清空"
            confirmDestructive
            colors={colors}
            onConfirm={() => {
              setShowClearConfirm(false);
              handleClearAll();
            }}
          >
            <div style={{ fontSize: '14px', lineHeight: '20px', color: colors.muted }}>
              {`将删除全部 ${historyItems.length} 条记录，操作不可恢复。`}
            </div>
          </SlmDialog>
        )}
      </div>
    );
  }

  // Measure View
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 390;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 844;
  const gaugeSize = Math.min(
    viewportW < 340 ? Math.max(220, viewportW - 34) : 296,
    Math.max(200, Math.min(296, viewportH * (debugOpen ? 0.34 : 0.44))),
  );

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        backgroundColor: colors.bg,
        display: 'flex',
        flexDirection: 'column',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        overflow: 'hidden',
      }}
    >
      <SlmTopBar
        title="零百加速"
        onBack={onBack}
        colors={colors}
        trailing={
          <>
            {devUnlocked && (
              <button
                type="button"
                data-testid="accel-sim-toggle"
                onClick={() => setDebugOpen((v) => !v)}
                className="slm-pressable"
                style={{
                  height: '28px',
                  borderRadius: '999px',
                  border: `0.5px solid ${debugOpen ? colors.accent : colors.hairline}`,
                  backgroundColor: debugOpen ? colors.accentDim : colors.surface2,
                  color: debugOpen ? colors.accent : colors.muted,
                  padding: '0 10px',
                  fontSize: '11px',
                  fontWeight: 600,
                  marginRight: '4px',
                }}
              >
                模拟
              </button>
            )}
            <VoiceIconButton
              enabled={voiceEnabled}
              colors={colors}
              onClick={() => {
                voicePlayerRef.current?.unlock();
                onToggleVoice(!voiceEnabled);
              }}
            />
            <HistoryIconButton
              hasRecords={historyItems.length > 0}
              enabled={canOpenHistory}
              colors={colors}
              onClick={() => setViewMode('history')}
            />
          </>
        }
      />

      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '0 16px',
          maxWidth: '520px',
          width: '100%',
          margin: '0 auto',
        }}
      >
        <div style={{ flex: 1 }} />
        <AccelGauge
          statusKind={statusKind}
          timerText={timerText}
          speedKmh={Math.max(0, Math.round(displayKmh))}
          progress={progress}
          locationGranted={locationGranted}
          isNewBest={statusKind === 'FINISHED_VALID' && newBestRef.current}
          invalidBadge={invalidBadge}
          diameter={gaugeSize}
          colors={colors}
        />
        <div style={{ flex: 1 }} />

        {/* ScoreStrip */}
        <div
          role="button"
          tabIndex={canOpenHistory ? 0 : -1}
          onClick={() => {
            if (canOpenHistory) setViewMode('history');
          }}
          className={`slm-floating-card ${canOpenHistory ? 'slm-pressable' : ''}`}
          style={{
            width: '100%',
            borderRadius: '20px',
            padding: '14px 6px',
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <ScoreMetric label="0–60" value={zeroTo60Text} colors={colors} />
          <div style={{ width: '0.5px', height: '24px', backgroundColor: colors.hairline }} />
          <ScoreMetric label="0–100" value={zeroTo100Text} colors={colors} />
          <div style={{ width: '0.5px', height: '24px', backgroundColor: colors.hairline }} />
          <ScoreMetric label="最佳" value={bestText} colors={colors} />
        </div>

        {/* Contextual Action Slot */}
        <div
          style={{
            height: '64px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginTop: '8px',
            marginBottom: '6px',
          }}
        >
          {action === 'CANCEL' && (
            <button
              type="button"
              onClick={handlePrimaryAction}
              className="slm-pressable slm-capsule-enter"
              style={{
                minWidth: '132px',
                height: '44px',
                borderRadius: '999px',
                border: `0.5px solid ${colors.red}`,
                backgroundColor: colors.redDim,
                color: colors.red,
                padding: '0 28px',
                fontSize: '13px',
                fontWeight: 600,
              }}
            >
              取消
            </button>
          )}
          {action === 'RETRY' && (
            <button
              type="button"
              onClick={handlePrimaryAction}
              className="slm-pressable slm-capsule-enter"
              style={{
                minWidth: '132px',
                height: '44px',
                borderRadius: '999px',
                border: `0.5px solid ${colors.accent}`,
                backgroundColor: colors.accentDim,
                color: colors.accent,
                padding: '0 28px',
                fontSize: '13px',
                fontWeight: 600,
              }}
            >
              重测
            </button>
          )}
        </div>
      </div>

      {/* Hidden 5-Scenario Simulation & 5-Voice Audition Drawer */}
      {devUnlocked && debugOpen && (
        <div
          className="slm-floating-card-strong slm-capsule-enter"
          style={{
            margin: '0 16px 10px',
            borderRadius: '20px',
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            maxWidth: '520px',
            width: 'calc(100% - 32px)',
            alignSelf: 'center',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  backgroundColor: runningScenario ? colors.green : colors.accent,
                }}
              />
              <span style={{ fontSize: '13px', fontWeight: 600, color: colors.text }}>
                {runningScenario
                  ? `运行中 · ${ACCEL_DEBUG_SCENARIOS.find((s) => s.id === runningScenario)?.label}`
                  : '零百模拟'}
              </span>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '11px', color: colors.muted }}>写入历史</span>
              <SlmSwitch
                checked={persistSim}
                onChange={setPersistSim}
                label="写入历史"
                colors={colors}
              />
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '6px',
            }}
          >
            {ACCEL_DEBUG_SCENARIOS.map((sc) => {
              const active = runningScenario === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => runScenario(sc.id)}
                  className="slm-pressable"
                  style={{
                    height: '32px',
                    borderRadius: '999px',
                    border: `0.5px solid ${active ? colors.accent : colors.hairline}`,
                    backgroundColor: active ? colors.accentDim : colors.surface2,
                    color: active ? colors.accent : colors.text,
                    padding: '0 12px',
                    fontSize: '11px',
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {sc.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {ACCEL_VOICE_OPTIONS.map((opt) => {
              const selected = auditionVoice === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setAuditionVoice(opt.id);
                    voicePlayerRef.current?.prepare(opt.id);
                  }}
                  className="slm-pressable"
                  style={{
                    height: '30px',
                    borderRadius: '999px',
                    border: `0.5px solid ${selected ? colors.accent : colors.hairline}`,
                    backgroundColor: selected ? colors.accentDim : colors.surface2,
                    color: selected ? colors.accent : colors.text,
                    padding: '0 12px',
                    fontSize: '11px',
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                voicePlayerRef.current?.unlock();
                void voicePlayerRef.current?.play('SPEED_60', auditionVoice);
              }}
              className="slm-pressable"
              style={{
                height: '34px',
                borderRadius: '10px',
                border: `0.5px solid ${colors.accent}`,
                backgroundColor: colors.accentDim,
                color: colors.accent,
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              试听「六十」
            </button>
            <button
              type="button"
              onClick={() => {
                voicePlayerRef.current?.unlock();
                void voicePlayerRef.current?.play('SPEED_100', auditionVoice);
              }}
              className="slm-pressable"
              style={{
                height: '34px',
                borderRadius: '10px',
                border: `0.5px solid ${colors.accent}`,
                backgroundColor: colors.accentDim,
                color: colors.accent,
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              试听「一百」
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ScoreMetric({
  label,
  value,
  colors,
}: {
  label: string;
  value: string;
  colors: SlmColors;
}) {
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <span
        className="slm-tabular"
        style={{ fontSize: '15px', lineHeight: '20px', fontWeight: 500, color: colors.text }}
      >
        {value}
      </span>
      <span style={{ marginTop: '3px', fontSize: '11px', lineHeight: '14px', color: colors.dim }}>
        {label}
      </span>
    </div>
  );
}

function VoiceIconButton({
  enabled,
  colors,
  onClick,
}: {
  enabled: boolean;
  colors: SlmColors;
  onClick: () => void;
}) {
  const strokeColor = enabled ? colors.accent : colors.dim;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label="速度语音提示"
      onClick={onClick}
      className="slm-pressable"
      style={{
        width: '44px',
        height: '44px',
        borderRadius: '50%',
        border: 'none',
        background: 'transparent',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
      }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M4 9.5H8L13.5 5V19L8 14.5H4V9.5Z"
          stroke={strokeColor}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        {enabled ? (
          <>
            <path
              d="M16.5 9.2C17.6 10.6 17.6 13.4 16.5 14.8"
              stroke={strokeColor}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <path
              d="M19.3 6.8C21.3 9.7 21.3 14.3 19.3 17.2"
              stroke={strokeColor}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </>
        ) : (
          <>
            <line x1="16.8" y1="9.2" x2="21.4" y2="14.8" stroke={strokeColor} strokeWidth="1.8" strokeLinecap="round" />
            <line x1="21.4" y1="9.2" x2="16.8" y2="14.8" stroke={strokeColor} strokeWidth="1.8" strokeLinecap="round" />
          </>
        )}
      </svg>
    </button>
  );
}

function HistoryIconButton({
  hasRecords,
  enabled,
  colors,
  onClick,
}: {
  hasRecords: boolean;
  enabled: boolean;
  colors: SlmColors;
  onClick: () => void;
}) {
  const strokeColor = enabled ? colors.text : colors.dim;
  return (
    <button
      type="button"
      disabled={!enabled}
      aria-label="历史记录"
      onClick={onClick}
      className={enabled ? 'slm-pressable' : undefined}
      style={{
        width: '44px',
        height: '44px',
        borderRadius: '50%',
        border: 'none',
        background: 'transparent',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 0,
        cursor: enabled ? 'pointer' : 'default',
      }}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12.5" r="8.2" stroke={strokeColor} strokeWidth="1.8" />
        <line x1="12" y1="12.5" x2="12" y2="8.2" stroke={strokeColor} strokeWidth="1.8" strokeLinecap="round" />
        <line x1="12" y1="12.5" x2="15.4" y2="13.8" stroke={strokeColor} strokeWidth="1.8" strokeLinecap="round" />
        {hasRecords && <circle cx="20.4" cy="4.2" r="2.8" fill={colors.accent} />}
      </svg>
    </button>
  );
}

function HistoryCard({
  item,
  expanded,
  detail,
  colors,
  onToggle,
  onRequestDelete,
}: {
  item: AccelHistoryItem;
  expanded: boolean;
  detail: ReturnType<typeof AccelHistoryFormatter.buildDetail> | null;
  colors: SlmColors;
  onToggle: () => void;
  onRequestDelete: () => void;
}) {
  const timeLabel = formatRecordTimestamp(item.startedAtMs);
  const meta = [timeLabel, item.qualityText].filter(Boolean).join(' · ');

  return (
    <div
      style={{
        borderRadius: '20px',
        backgroundColor: colors.surface,
        border: `0.5px solid ${item.isBest ? colors.accent : colors.hairline}`,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 6px 10px 14px',
        }}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={onToggle}
          className="slm-pressable"
          style={{ flex: 1, minWidth: 0, padding: '2px 0' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span
              className="slm-tabular"
              style={{
                fontSize: '20px',
                lineHeight: '24px',
                fontWeight: 600,
                color: item.valid ? colors.text : colors.amber,
              }}
            >
              {item.valid ? item.durationText : '无效'}
            </span>
            {item.isBest && (
              <span
                style={{
                  borderRadius: '7px',
                  backgroundColor: colors.accentDim,
                  color: colors.accent,
                  padding: '2px 7px',
                  fontSize: '11px',
                  fontWeight: 600,
                }}
              >
                最佳
              </span>
            )}
          </div>
          {meta && (
            <div
              className="slm-tabular"
              style={{ marginTop: '4px', fontSize: '12px', color: colors.muted }}
            >
              {meta}
            </div>
          )}
        </div>
        <button
          type="button"
          aria-label="删除记录"
          onClick={onRequestDelete}
          className="slm-pressable"
          style={{
            width: '36px',
            height: '36px',
            borderRadius: '50%',
            border: 'none',
            background: 'transparent',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
            <line x1="1" y1="1" x2="9" y2="9" stroke={colors.dim} strokeWidth="1.6" strokeLinecap="round" />
            <line x1="9" y1="1" x2="1" y2="9" stroke={colors.dim} strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      {expanded && detail && (
        <div style={{ padding: '0 14px 14px' }}>
          <div style={{ height: '0.5px', backgroundColor: colors.hairline, marginBottom: '10px' }} />
          <div
            style={{
              borderRadius: '14px',
              backgroundColor: colors.surface2,
              padding: '10px 6px',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <DetailMetric label="0–60" value={detail.zeroTo60Text} colors={colors} />
            <div style={{ width: '0.5px', height: '24px', backgroundColor: colors.hairline }} />
            <DetailMetric label="平均加速" value={detail.totalGText} colors={colors} />
            <div style={{ width: '0.5px', height: '24px', backgroundColor: colors.hairline }} />
            <DetailMetric label="起步辅助" value={detail.assistText} colors={colors} />
          </div>

          {detail.segments.length > 0 && (
            <div
              style={{
                marginTop: '10px',
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '6px 8px',
              }}
            >
              {detail.segments.map((seg) => (
                <div
                  key={seg.rangeLabel}
                  style={{
                    borderRadius: '10px',
                    backgroundColor: colors.surface2,
                    padding: '7px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span className="slm-tabular" style={{ fontSize: '11px', color: colors.muted }}>
                    {seg.rangeLabel}
                  </span>
                  <span
                    className="slm-tabular"
                    style={{
                      fontSize: '12px',
                      fontWeight: 500,
                      color: seg.valid ? colors.text : colors.dim,
                    }}
                  >
                    {seg.durationText}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DetailMetric({
  label,
  value,
  colors,
}: {
  label: string;
  value: string;
  colors: SlmColors;
}) {
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <span
        className="slm-tabular"
        style={{ fontSize: '13px', lineHeight: '17px', fontWeight: 600, color: colors.text }}
      >
        {value}
      </span>
      <span style={{ marginTop: '2px', fontSize: '11px', color: colors.dim }}>{label}</span>
    </div>
  );
}
