import { useEffect, useRef } from 'react';
import {
  SLM_MOTION,
  SPEED_GAUGE_START_ANGLE_DEG,
  SPEED_GAUGE_SWEEP_ANGLE_DEG,
  type SlmColors,
  computeSearchingBreathAlpha,
  hexWithAlpha,
  prefersReducedMotion,
  stepSpring,
} from '../theme/tokens';

export type AccelStatusKind =
  | 'WAITING_GPS'
  | 'WAITING_STANDSTILL'
  | 'READY_LAUNCH'
  | 'RUNNING'
  | 'FINISHED_VALID'
  | 'FINISHED_INVALID';

export interface AccelGaugeProps {
  statusKind: AccelStatusKind;
  timerText: string;
  speedKmh: number;
  progress: number;
  locationGranted: boolean;
  isNewBest: boolean;
  invalidBadge: string | null;
  diameter: number;
  colors: SlmColors;
}

const TICK_60_FRAC = 0.6;

/**
 * 1:1 port of Android AccelGauge (AccelScreen.kt):
 * Unified with SpeedGauge (45 deg / 270 deg, accent -> blue arc, 60 km/h notch, green ready dot),
 * running on-demand rAF with AccelGaugeSpring (0.90 / 220).
 */
export function AccelGauge({
  statusKind,
  timerText,
  speedKmh,
  progress,
  locationGranted,
  isNewBest,
  invalidBadge,
  diameter,
  colors,
}: AccelGaugeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const heroRef = useRef<HTMLDivElement | null>(null);
  const wakeRef = useRef<(() => void) | null>(null);

  const searching = !locationGranted || statusKind === 'WAITING_GPS';
  const breathing = searching && locationGranted;
  const isReady = statusKind === 'READY_LAUNCH';
  const clampedTarget = Math.max(0, Math.min(1, progress));

  const stateRef = useRef({
    target: clampedTarget,
    value: clampedTarget,
    vel: 0,
    breathing,
    isReady,
    diameter,
    colors,
  });

  useEffect(() => {
    const s = stateRef.current;
    s.target = clampedTarget;
    s.breathing = breathing;
    s.isReady = isReady;
    s.diameter = diameter;
    s.colors = colors;
    if (prefersReducedMotion()) {
      s.value = clampedTarget;
      s.vel = 0;
    }
    wakeRef.current?.();
  }, [clampedTarget, breathing, isReady, diameter, colors]);

  useEffect(() => {
    let rafId: number | null = null;
    let lastTs = performance.now();

    const draw = (now: number) => {
      rafId = null;
      const dtSec = Math.max(0, Math.min(0.05, (now - lastTs) / 1000));
      lastTs = now;
      const s = stateRef.current;
      const reduced = prefersReducedMotion();
      let settled = true;

      if (!reduced) {
        const res = stepSpring(s.value, s.vel, s.target, SLM_MOTION.accelGaugeSpring, dtSec);
        s.value = res.value;
        s.vel = res.velocity;
        settled = res.settled;
      }

      const breathAlpha = s.breathing ? computeSearchingBreathAlpha(now, reduced) : 1.0;
      if (heroRef.current) {
        heroRef.current.style.opacity = String(breathAlpha);
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const px = Math.round(s.diameter * dpr);
        if (canvas.width !== px || canvas.height !== px) {
          canvas.width = px;
          canvas.height = px;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, s.diameter, s.diameter);

          const stroke = s.diameter * 0.0405;
          const cx = s.diameter / 2;
          const cy = s.diameter / 2;
          const r = (s.diameter - stroke) / 2;
          const startRad = (SPEED_GAUGE_START_ANGLE_DEG * Math.PI) / 180;
          const fullEndRad =
            ((SPEED_GAUGE_START_ANGLE_DEG + SPEED_GAUGE_SWEEP_ANGLE_DEG) * Math.PI) / 180;

          // Track arc
          ctx.beginPath();
          ctx.arc(cx, cy, r, startRad, fullEndRad, false);
          ctx.strokeStyle = s.colors.gaugeTrack;
          ctx.globalAlpha = breathAlpha;
          ctx.lineWidth = stroke;
          ctx.lineCap = 'round';
          ctx.stroke();

          // Subtle 60 km/h milestone notch
          const angle60Rad =
            ((SPEED_GAUGE_START_ANGLE_DEG + SPEED_GAUGE_SWEEP_ANGLE_DEG * TICK_60_FRAC) * Math.PI) /
            180;
          ctx.beginPath();
          ctx.arc(
            cx + r * Math.cos(angle60Rad),
            cy + r * Math.sin(angle60Rad),
            stroke * 0.2,
            0,
            Math.PI * 2,
          );
          ctx.fillStyle = hexWithAlpha(s.colors.dim, 0.55);
          ctx.globalAlpha = breathAlpha;
          ctx.fill();

          // Progress arc or green ready dot
          if (s.value > 0.001) {
            const endRad =
              ((SPEED_GAUGE_START_ANGLE_DEG + SPEED_GAUGE_SWEEP_ANGLE_DEG * s.value) * Math.PI) /
              180;
            const grad = ctx.createLinearGradient(0, 0, s.diameter, s.diameter);
            grad.addColorStop(0, s.colors.accent);
            grad.addColorStop(1, s.colors.blue);

            ctx.beginPath();
            ctx.arc(cx, cy, r, startRad, endRad, false);
            ctx.strokeStyle = grad;
            ctx.globalAlpha = 1.0;
            ctx.lineWidth = stroke;
            ctx.lineCap = 'round';
            ctx.stroke();
          } else if (s.isReady) {
            ctx.beginPath();
            ctx.arc(
              cx + r * Math.cos(startRad),
              cy + r * Math.sin(startRad),
              stroke * 0.42,
              0,
              Math.PI * 2,
            );
            ctx.fillStyle = s.colors.green;
            ctx.globalAlpha = 1.0;
            ctx.fill();
          }
          ctx.restore();
        }
      }

      if ((!reduced && s.breathing) || !settled) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    const wake = () => {
      if (rafId !== null) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(draw);
    };

    wakeRef.current = wake;
    wake();
    return () => {
      wakeRef.current = null;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const heroSize = Math.round(diameter * 0.305);
  const heroColor = searching
    ? colors.muted
    : statusKind === 'FINISHED_INVALID'
      ? colors.amber
      : colors.text;

  return (
    <div
      style={{
        position: 'relative',
        width: `${diameter}px`,
        height: `${diameter}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          width: `${diameter}px`,
          height: `${diameter}px`,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <div
          ref={heroRef}
          className="slm-tabular"
          style={{
            fontSize: `${heroSize}px`,
            lineHeight: 0.95,
            fontWeight: 300,
            letterSpacing: '-0.04em',
            color: heroColor,
            transition: 'color 240ms ease',
            whiteSpace: 'nowrap',
          }}
        >
          {searching ? '—' : timerText}
        </div>
        <div
          style={{
            marginTop: '12px',
            paddingLeft: '1.5px',
            fontSize: '12px',
            lineHeight: '12px',
            fontWeight: 500,
            letterSpacing: '3px',
            color: colors.muted,
            whiteSpace: 'nowrap',
          }}
        >
          SEC
        </div>
        <div
          style={{
            marginTop: '18px',
            height: '27px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <GaugeSubSlot
            statusKind={statusKind}
            speedKmh={speedKmh}
            locationGranted={locationGranted}
            isNewBest={isNewBest}
            invalidBadge={invalidBadge}
            colors={colors}
          />
        </div>
      </div>
    </div>
  );
}

function GaugeSubSlot({
  statusKind,
  speedKmh,
  locationGranted,
  isNewBest,
  invalidBadge,
  colors,
}: {
  statusKind: AccelStatusKind;
  speedKmh: number;
  locationGranted: boolean;
  isNewBest: boolean;
  invalidBadge: string | null;
  colors: SlmColors;
}) {
  if (!locationGranted) {
    return <MinimalPill text="无权限" bg={colors.amberDim} fg={colors.amber} />;
  }
  if (statusKind === 'WAITING_GPS') return null;
  if (statusKind === 'READY_LAUNCH') {
    return <MinimalPill text="就绪" bg={colors.greenDim} fg={colors.green} />;
  }
  if (statusKind === 'WAITING_STANDSTILL') {
    if (speedKmh > 0) {
      return (
        <span className="slm-tabular" style={{ fontSize: '12px', color: colors.muted }}>
          {`${speedKmh} km/h`}
        </span>
      );
    }
    return <span style={{ fontSize: '11px', color: colors.dim }}>停稳中</span>;
  }
  if (statusKind === 'RUNNING') {
    return (
      <span className="slm-tabular" style={{ fontSize: '12px', color: colors.muted }}>
        {`${speedKmh} km/h`}
      </span>
    );
  }
  if (statusKind === 'FINISHED_VALID') {
    return isNewBest ? <MinimalPill text="新纪录" bg={colors.accentDim} fg={colors.accent} /> : null;
  }
  return <MinimalPill text={invalidBadge || '无效'} bg={colors.amberDim} fg={colors.amber} />;
}

function MinimalPill({ text, bg, fg }: { text: string; bg: string; fg: string }) {
  return (
    <span
      className="slm-capsule-enter"
      style={{
        borderRadius: '999px',
        backgroundColor: bg,
        color: fg,
        padding: '4px 12px',
        fontSize: '11px',
        lineHeight: '14px',
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }}
    >
      {text}
    </span>
  );
}
