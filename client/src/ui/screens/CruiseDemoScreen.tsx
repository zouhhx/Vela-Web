import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CRUISE_DEMO_STEPS,
  CRUISE_DEMO_TOTAL_DURATION_MS,
  buildCruiseDemoFrame,
  demoStepIndexAt,
  demoStepStartMs,
} from '../../demo/cruiseDemoScenario';
import { SevereEdgeGlow } from '../components/SevereEdgeGlow';
import type { SlmColors } from '../theme/tokens';
import { CruiseContent } from './CruiseContent';

export interface CruiseDemoScreenProps {
  thresholdPct: number;
  colors: SlmColors;
  onExit: () => void;
}

/**
 * 1:1 port of Android CruiseDemoActivity.kt:
 * Drives exact production CruiseContent + SevereEdgeGlow over the 10-stage timeline.
 * Tap blank screen area to collapse/expand the top compact controller.
 */
export function CruiseDemoScreen({ thresholdPct, colors, onExit }: CruiseDemoScreenProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [showControlCard, setShowControlCard] = useState(true);

  const anchoredStepRef = useRef(-1);
  const stepAnchorEpochRef = useRef(Date.now());
  const currentStepIdx = demoStepIndexAt(elapsedMs);
  if (currentStepIdx !== anchoredStepRef.current) {
    anchoredStepRef.current = currentStepIdx;
    stepAnchorEpochRef.current = Date.now();
  }

  useEffect(() => {
    if (!playing) return;
    let lastTick = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.max(0, Math.min(250, now - lastTick));
      lastTick = now;
      setElapsedMs((prev) => {
        const next = Math.min(CRUISE_DEMO_TOTAL_DURATION_MS, prev + dt);
        if (next >= CRUISE_DEMO_TOTAL_DURATION_MS) {
          setPlaying(false);
        }
        return next;
      });
    }, 80);
    return () => window.clearInterval(id);
  }, [playing]);

  const frame = useMemo(
    () => buildCruiseDemoFrame(elapsedMs, thresholdPct, stepAnchorEpochRef.current),
    [elapsedMs, thresholdPct],
  );

  const jumpToStep = (targetIndex: number) => {
    const clamped = Math.max(0, Math.min(CRUISE_DEMO_STEPS.length - 1, targetIndex));
    anchoredStepRef.current = -1;
    setElapsedMs(demoStepStartMs(clamped));
    setPlaying(true);
  };

  const restart = () => {
    anchoredStepRef.current = -1;
    setElapsedMs(0);
    setPlaying(true);
  };

  return (
    <div
      onClick={() => setShowControlCard((v) => !v)}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        backgroundColor: colors.bg,
        overflow: 'hidden',
      }}
    >
      <CruiseContent state={frame.uiState} colors={colors} />
      <SevereEdgeGlow active={frame.severeAlertActive} colors={colors} />

      {showControlCard ? (
        <div
          style={{
            position: 'fixed',
            top: 'calc(env(safe-area-inset-top, 0px) + 8px)',
            left: 0,
            right: 0,
            display: 'flex',
            justifyContent: 'center',
            padding: '0 12px',
            pointerEvents: 'none',
            zIndex: 50,
          }}
        >
        <div
          onClick={(e) => e.stopPropagation()}
          className="slm-floating-card-strong slm-capsule-enter"
          style={{
            width: '100%',
            maxWidth: '376px',
            borderRadius: '20px',
            padding: '10px 13px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            pointerEvents: 'auto',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
              <span
                className="slm-tabular"
                style={{
                  borderRadius: '999px',
                  backgroundColor: colors.accentDim,
                  color: colors.accent,
                  padding: '3px 8px',
                  fontSize: '11px',
                  fontWeight: 600,
                  flexShrink: 0,
                }}
              >
                {`${frame.step.stageNumber}/10`}
              </span>
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: 600,
                  color: colors.text,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {frame.step.title}
              </span>
            </div>
            <span
              className="slm-tabular"
              style={{ fontSize: '11px', color: colors.muted, flexShrink: 0 }}
            >
              {`+${thresholdPct}%`}
            </span>
          </div>

          <div
            style={{
              width: '100%',
              height: '3px',
              borderRadius: '999px',
              backgroundColor: colors.surface2,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${Math.max(2, frame.totalProgress * 100).toFixed(1)}%`,
                height: '100%',
                backgroundColor: colors.accent,
                transition: 'width 80ms linear',
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.05fr 1fr 0.8fr 0.8fr', gap: '6px' }}>
            <DemoBtn
              label="上一段"
              disabled={frame.stepIndex === 0}
              onClick={() => jumpToStep(frame.stepIndex - 1)}
              colors={colors}
            />
            <DemoBtn
              label={frame.finished ? '重播' : playing ? '暂停' : '继续'}
              accent
              onClick={() => (frame.finished ? restart() : setPlaying((v) => !v))}
              colors={colors}
            />
            <DemoBtn
              label="下一段"
              disabled={frame.stepIndex >= CRUISE_DEMO_STEPS.length - 1}
              onClick={() => jumpToStep(frame.stepIndex + 1)}
              colors={colors}
            />
            <DemoBtn label="重播" onClick={restart} colors={colors} />
            <DemoBtn label="退出" destructive onClick={onExit} colors={colors} />
          </div>
        </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setShowControlCard(true);
          }}
          className="slm-floating-card-strong slm-pressable slm-tabular"
          style={{
            position: 'fixed',
            top: 'calc(env(safe-area-inset-top, 0px) + 8px)',
            left: '12px',
            zIndex: 50,
            borderRadius: '999px',
            padding: '6px 12px',
            fontSize: '11px',
            fontWeight: 500,
            color: colors.muted,
          }}
        >
          {`演示 ${frame.step.stageNumber}/10`}
        </button>
      )}
    </div>
  );
}

function DemoBtn({
  label,
  onClick,
  colors,
  disabled = false,
  accent = false,
  destructive = false,
}: {
  label: string;
  onClick: () => void;
  colors: SlmColors;
  disabled?: boolean;
  accent?: boolean;
  destructive?: boolean;
}) {
  const bg = disabled
    ? colors.surface2
    : destructive
      ? colors.redDim
      : accent
        ? colors.accentDim
        : colors.surface2;
  const fg = disabled
    ? colors.dim
    : destructive
      ? colors.red
      : accent
        ? colors.accent
        : colors.text;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={disabled ? undefined : 'slm-pressable'}
      style={{
        minHeight: '32px',
        borderRadius: '10px',
        border: 'none',
        backgroundColor: bg,
        color: fg,
        opacity: disabled ? 0.45 : 1,
        fontSize: '12px',
        fontWeight: 600,
        padding: '0 6px',
        whiteSpace: 'nowrap',
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      {label}
    </button>
  );
}
